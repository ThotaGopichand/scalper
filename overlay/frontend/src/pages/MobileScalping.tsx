import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlignHorizontalJustifyCenter,
  ArrowUpRight,
  CandlestickChart,
  ChartNoAxesColumn,
  ChevronDown,
  Clock3,
  Ellipsis,
  Layers,
  ListTree,
  Maximize2,
  Palette,
  PanelsTopLeft,
  ScanLine,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react'
import { createLinkGroup } from 'openalgo-charts'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { scalpingApi } from '@/api/scalping'
import { type QuotesData, tradingApi } from '@/api/trading'
import { ChartDrawToolbar } from '@/components/scalping/ChartDrawToolbar'
import { CostEstimate } from '@/components/scalping/CostEstimate'
import { IndexTriggerDialog } from '@/components/scalping/IndexTriggerDialog'
import { type ActiveChartSide, MobileChartSwitch } from '@/components/scalping/MobileChartSwitch'
import { MobileConfigDialog, type MobileExchange } from '@/components/scalping/MobileConfigDialog'
import {
  ActionRow,
  LayoutPicker,
  OneClickSetting,
  SettingSwitch,
  SettingsSheet,
  ThemeGallery,
} from '@/components/scalping/MobileSettings'
import { MobileStrikeButton } from '@/components/scalping/MobileStrikeButton'
import '@/components/scalping/mobile-chart-controls.css'
import { type CapitalBuyLeg, PositionDrawer } from '@/components/scalping/PositionDrawer'
import { RiskLockBanner } from '@/components/scalping/RiskGuardPanel'
import type { ScalpSpotEntryItem, ScalpSpotTriggerItem } from '@/components/scalping/ScalpChart'
import { ScalpingGuideDialog } from '@/components/scalping/ScalpingGuideDialog'
import { SetSLDialog } from '@/components/scalping/SetSLDialog'
import { newEntryId, SpotEntryDialog } from '@/components/scalping/SpotEntryDialog'
import { type IndexEntryState, useIndexEntry } from '@/hooks/useIndexEntry'
import { indexTriggerKey, legTriggerId, useIndexTrigger } from '@/hooks/useIndexTrigger'
import { useMarketData } from '@/hooks/useMarketData'
import { useOIProfile } from '@/hooks/useOIProfile'
import { useOrderEventRefresh } from '@/hooks/useOrderEventRefresh'
import { useScalpingRiskGuard } from '@/hooks/useScalpingRiskGuard'
import { findLegSL, type SLState, slKey, useTrailingSL } from '@/hooks/useTrailingSL'
import { isBookTimestampToday } from '@/lib/scalpingBooks'
import {
  type BrokerageRate,
  loadBrokerageRate,
  subscribeBrokerageRate,
} from '@/lib/scalpingCharges'
import type { ScalpDrawTool } from '@/lib/scalpingDrawings'
import {
  loadScalpFeedbackEnabled,
  saveScalpFeedbackEnabled,
  triggerScalpCue,
} from '@/lib/scalpingFeedback'
import { buildScalpingDisplayMtm } from '@/lib/scalpingMtm'
import { priceDecimals } from '@/lib/scalpingPrice'
import { buildPositionRows } from '@/lib/scalpingRows'
import { buildScalpingScopeKeySet, isInScalpingScope } from '@/lib/scalpingScope'
import {
  buildPredefinedSLState,
  buildUpdatedSLFromDrag,
  clearLevelFromSL,
  formatSLBadge,
  inferPositionSpotBias,
  shortLegLabel,
  toPositionLine,
} from '@/lib/scalpingSL'
import { loadScalpThemeId, type ScalpThemeId, saveScalpThemeId } from '@/lib/scalpingThemes'
import { mergeTick, type TickView } from '@/lib/scalpingTick'
import { useAuthStore } from '@/stores/authStore'
import { useThemeStore } from '@/stores/themeStore'
import type {
  OptionChainRow,
  OptionType,
  ScalpingAction,
  ScalpingPositionRow,
  ScalpingProduct,
  SelectedLeg,
} from '@/types/scalping'
import { showToast } from '@/utils/toast'

const ScalpChart = lazy(() =>
  import('@/components/scalping/ScalpChart').then((m) => ({ default: m.ScalpChart }))
)

const DEFAULT_STRIKE_COUNT = 10
const MAX_LOTS = 20
const ORDER_COOLDOWN_MS = 120
const ARMED_STORAGE_KEY = 'scalping.armed'
const CHART_TF_STORAGE_KEY = 'scalping.chartTf'
const SPLIT_STORAGE_KEY = 'scalping.mobile.split'
const ZEN_STORAGE_KEY = 'scalping.mobile.zen'
const VOL_STORAGE_KEY = 'scalping.mobile.vol'
const INDEX_LEVELS_STORAGE_KEY = 'oa-scalp-index-levels'
const OI_PROFILE_STORAGE_KEY = 'oa-scalp-oi-profile'
const CHART_TIMEFRAMES = ['1m', '5m', '15m'] as const

type MobileLayoutMode = 'split' | 'single'

function loadLayoutMode(): MobileLayoutMode {
  try {
    const v = localStorage.getItem(SPLIT_STORAGE_KEY)
    if (v === 'single' || v === '0') return 'single'
    if (v === 'split' || v === 'pip') return 'split'
  } catch {
    // ignore storage failures
  }
  return 'split'
}

const DEFAULT_UNDERLYING: Record<MobileExchange, string> = {
  NFO: 'NIFTY',
  BFO: 'SENSEX',
  MCX: 'CRUDEOIL',
  CDS: 'USDINR',
}

const BOOK_EVENTS = [
  'order_event',
  'analyzer_update',
  'close_position_event',
  'cancel_order_event',
  'modify_order_event',
  'scalping_index_entry_update',
  'scalping_index_trigger_update',
  'scalping_sl_update',
] as const

const TICK_STALE_MS = 5000
const REFRESH_THROTTLE_MS = 400

interface SLTarget {
  symbol: string
  exchange: string
  product: ScalpingProduct
  optionType: OptionType
}

function loadBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

function loadChartTf(): string {
  try {
    const v = localStorage.getItem(CHART_TF_STORAGE_KEY)
    if (v && (CHART_TIMEFRAMES as readonly string[]).includes(v)) return v
  } catch {
    // ignore storage failures
  }
  return '1m'
}

function apiErrorMessage(e: unknown): string {
  const err = e as { response?: { data?: { message?: string } }; message?: string }
  return err.response?.data?.message || err.message || 'Order failed'
}

function buildLeg(
  row: OptionChainRow | undefined,
  type: 'ce' | 'pe',
  foExchange: string
): SelectedLeg | null {
  if (!row) return null
  const leg = row[type]
  if (!leg?.symbol) return null
  return {
    symbol: leg.symbol,
    exchange: foExchange,
    optionType: type.toUpperCase() as OptionType,
    strike: row.strike,
    lotsize: leg.lotsize ?? 0,
    tickSize: leg.tick_size ?? 0,
  }
}

export default function MobileScalping() {
  const apiKey = useAuthStore((s) => s.apiKey)
  const brokerName = useAuthStore((s) => s.user?.broker)
  const appMode = useThemeStore((s) => s.appMode)
  const queryClient = useQueryClient()
  const [brokerageRate, setBrokerageRate] = useState<BrokerageRate>(() =>
    loadBrokerageRate(brokerName)
  )

  useEffect(() => {
    setBrokerageRate(loadBrokerageRate(brokerName))
    return subscribeBrokerageRate(brokerName, setBrokerageRate)
  }, [brokerName])

  const [exchange, setExchange] = useState<MobileExchange>('NFO')
  const [underlying, setUnderlying] = useState<string>(DEFAULT_UNDERLYING.NFO)
  const [expiry, setExpiry] = useState<string>('')
  const [ceStrike, setCeStrike] = useState<string>('')
  const [peStrike, setPeStrike] = useState<string>('')

  const [layoutMode, setLayoutMode] = useState<MobileLayoutMode>(loadLayoutMode)
  const [zenMode, setZenMode] = useState<boolean>(() => loadBool(ZEN_STORAGE_KEY, false))
  const [showVolume, setShowVolume] = useState<boolean>(() => loadBool(VOL_STORAGE_KEY, true))
  const [showIndexLevels, setShowIndexLevels] = useState<boolean>(() =>
    loadBool(INDEX_LEVELS_STORAGE_KEY, true)
  )
  const [showOiProfile, setShowOiProfile] = useState<boolean>(() =>
    loadBool(OI_PROFILE_STORAGE_KEY, false)
  )
  const [chartTheme, setChartTheme] = useState<ScalpThemeId>(loadScalpThemeId)
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(orientation: landscape)').matches
      : false
  )
  const [activeSide, setActiveSide] = useState<ActiveChartSide>('CE')
  const [chartTf, setChartTf] = useState<string>(loadChartTf)
  const [alignNonce, setAlignNonce] = useState(0)
  const chartLinkGroup = useMemo(() => createLinkGroup({ crosshair: true, viewport: true }), [])
  useEffect(() => () => chartLinkGroup.destroy(), [chartLinkGroup])
  const [toolsOpen, setToolsOpen] = useState(false)
  const [chainOpen, setChainOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [closingKeys, setClosingKeys] = useState<Set<string>>(() => new Set())
  const closingKeysRef = useRef<Set<string>>(new Set())
  const [closingAll, setClosingAll] = useState(false)
  const closingAllRef = useRef(false)
  const [pendingOrderKeys, setPendingOrderKeys] = useState<Set<string>>(() => new Set())
  const orderPendingRef = useRef<Set<string>>(new Set())
  const [soundEnabled, setSoundEnabled] = useState<boolean>(loadScalpFeedbackEnabled)
  const [configOpen, setConfigOpen] = useState(false)
  const [configSection, setConfigSection] = useState<'Contract' | 'Orders'>('Contract')
  const openConfig = (section: 'Contract' | 'Orders' = 'Contract') => {
    setConfigSection(section)
    setConfigOpen(true)
  }

  const [armed, setArmed] = useState<boolean>(() => loadBool(ARMED_STORAGE_KEY, false))
  const [lots, setLots] = useState(1)
  const [product, setProduct] = useState<ScalpingProduct>('NRML')

  const [predefSlOn, setPredefSlOn] = useState(false)
  const [predefSlValue, setPredefSlValue] = useState('')
  const [predefSlUnit, setPredefSlUnit] = useState<'PTS' | 'PCT'>('PTS')
  const [predefTgtOn, setPredefTgtOn] = useState(false)
  const [predefTgtValue, setPredefTgtValue] = useState('')
  const [predefTgtUnit, setPredefTgtUnit] = useState<'PTS' | 'PCT'>('PTS')
  const [predefTrailStep, setPredefTrailStep] = useState('')

  useEffect(() => {
    try {
      localStorage.setItem(ARMED_STORAGE_KEY, armed ? '1' : '0')
    } catch {
      // ignore storage failures
    }
  }, [armed])

  useEffect(() => {
    try {
      localStorage.setItem(CHART_TF_STORAGE_KEY, chartTf)
    } catch {
      // ignore storage failures
    }
  }, [chartTf])

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_STORAGE_KEY, layoutMode)
    } catch {
      // ignore storage failures
    }
  }, [layoutMode])

  useEffect(() => {
    try {
      localStorage.setItem(ZEN_STORAGE_KEY, zenMode ? '1' : '0')
    } catch {
      // ignore storage failures
    }
  }, [zenMode])

  useEffect(() => {
    try {
      localStorage.setItem(VOL_STORAGE_KEY, showVolume ? '1' : '0')
    } catch {
      // ignore storage failures
    }
  }, [showVolume])

  useEffect(() => {
    try {
      localStorage.setItem(INDEX_LEVELS_STORAGE_KEY, showIndexLevels ? '1' : '0')
    } catch {
      // ignore storage failures
    }
  }, [showIndexLevels])

  useEffect(() => {
    try {
      localStorage.setItem(OI_PROFILE_STORAGE_KEY, showOiProfile ? '1' : '0')
    } catch {
      // ignore storage failures
    }
  }, [showOiProfile])

  useEffect(() => {
    saveScalpThemeId(chartTheme)
  }, [chartTheme])

  const [maximizedPane, setMaximizedPane] = useState<'INDEX' | 'OPTION' | null>(null)
  const [drawTool, setDrawTool] = useState<ScalpDrawTool>(null)
  const [armedEntryPick, setArmedEntryPick] = useState<{
    optionType: OptionType
    slPts: number
    tpPts: number
  } | null>(null)
  const indexDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const optionDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const wasNativeFullscreenRef = useRef(false)

  const exitFullscreenPane = useCallback(() => {
    setMaximizedPane(null)
    setDrawTool(null)
    setArmedEntryPick(null)
    wasNativeFullscreenRef.current = false
    try {
      const ori = screen.orientation as ScreenOrientation & { unlock?: () => void }
      ori?.unlock?.()
      if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {})
      }
    } catch {
      /* ignore orientation unlock errors */
    }
  }, [])

  const enterFullscreenPane = useCallback((pane: 'INDEX' | 'OPTION') => {
    setDrawTool(null)
    if (pane === 'OPTION') setArmedEntryPick(null)
    setMaximizedPane(pane)
    try {
      const root = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void
      }
      const tryLock = () => {
        try {
          const ori = screen.orientation as ScreenOrientation & {
            lock?: (o: 'landscape' | 'portrait' | 'any') => Promise<void>
          }
          const res = ori?.lock?.('landscape')
          if (res && typeof res.catch === 'function') void res.catch(() => {})
        } catch {
          /* iOS / non-fullscreen browsers ignore orientation lock */
        }
      }
      if (!document.fullscreenElement) {
        const fsPromise = root.requestFullscreen
          ? root.requestFullscreen()
          : root.webkitRequestFullscreen?.()
        if (fsPromise && typeof (fsPromise as Promise<void>).then === 'function') {
          void (fsPromise as Promise<void>).then(tryLock).catch(tryLock)
        } else {
          tryLock()
        }
      } else {
        tryLock()
      }
    } catch {
      /* fixed inset-0 overlay remains active even if Fullscreen API is unavailable */
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onFsChange = () => {
      if (document.fullscreenElement) {
        wasNativeFullscreenRef.current = true
      } else if (wasNativeFullscreenRef.current && maximizedPane !== null) {
        wasNativeFullscreenRef.current = false
        setMaximizedPane(null)
        setDrawTool(null)
        setArmedEntryPick(null)
        try {
          const ori = screen.orientation as ScreenOrientation & { unlock?: () => void }
          ori?.unlock?.()
        } catch {
          /* ignore */
        }
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (chainOpen) {
        setChainOpen(false)
      } else if (armedEntryPick) {
        setArmedEntryPick(null)
      } else if (drawTool) {
        setDrawTool(null)
      } else if (maximizedPane) {
        exitFullscreenPane()
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [maximizedPane, drawTool, armedEntryPick, chainOpen, exitFullscreenPane])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(orientation: landscape)')
    const onChange = (e: MediaQueryListEvent) => setIsLandscape(e.matches)
    setIsLandscape(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const handleExchangeChange = (nextEx: MobileExchange) => {
    setExchange(nextEx)
    setUnderlying(DEFAULT_UNDERLYING[nextEx])
    setExpiry('')
    setCeStrike('')
    setPeStrike('')
  }

  const handleSelectUnderlying = (sym: string) => {
    setUnderlying(sym)
    setExpiry('')
    setCeStrike('')
    setPeStrike('')
  }

  const { data: allUndResp } = useQuery({
    queryKey: ['scalping', 'allunderlyings', exchange, 'options'],
    queryFn: () => scalpingApi.getAllUnderlyings(exchange, 'options'),
    staleTime: 5 * 60 * 1000,
  })
  const allUnderlyings = useMemo(() => allUndResp?.data ?? [], [allUndResp])

  const { data: expiryResp } = useQuery({
    queryKey: ['scalping', 'expiry', exchange, underlying],
    queryFn: () => scalpingApi.getExpiry(underlying, exchange, 'options'),
    enabled: !!underlying,
  })
  const expiries = useMemo(() => expiryResp?.data ?? [], [expiryResp])
  if (underlying && !expiry && expiries[0]) {
    setExpiry(expiries[0])
  }

  const { data: chainResp } = useQuery({
    queryKey: ['scalping', 'strikes', exchange, underlying, expiry],
    queryFn: () => scalpingApi.getStrikes(underlying, exchange, expiry, DEFAULT_STRIKE_COUNT),
    enabled: !!underlying && !!expiry,
  })
  const chain = useMemo(() => chainResp?.chain ?? [], [chainResp])
  const foExchange = chainResp?.fo_exchange ?? exchange
  const underlyingSym = chainResp?.underlying_symbol ?? ''
  const underlyingExch = chainResp?.underlying_exchange ?? ''

  useEffect(() => {
    if (chainResp?.atm_strike == null || chain.length === 0) return
    const atm = String(chainResp.atm_strike)
    const strikes = new Set(chain.map((r) => String(r.strike)))
    setCeStrike((prev) => (prev && strikes.has(prev) ? prev : atm))
    setPeStrike((prev) => (prev && strikes.has(prev) ? prev : atm))
  }, [chainResp, chain])

  const ceLeg = useMemo(
    () =>
      buildLeg(
        chain.find((r) => String(r.strike) === ceStrike),
        'ce',
        foExchange
      ),
    [chain, ceStrike, foExchange]
  )
  const peLeg = useMemo(
    () =>
      buildLeg(
        chain.find((r) => String(r.strike) === peStrike),
        'pe',
        foExchange
      ),
    [chain, peStrike, foExchange]
  )

  const activeOptSide: OptionType = activeSide === 'PE' ? 'PE' : 'CE'
  const selectedRow = useRef<HTMLDivElement>(null)
  const chainReady = chainOpen && chain.length > 0
  useEffect(() => {
    if (chainReady) selectedRow.current?.scrollIntoView({ block: 'center' })
  }, [chainReady])

  const activeOptLeg = activeOptSide === 'PE' ? peLeg : ceLeg

  const {
    data: posResp,
    dataUpdatedAt: posUpdatedAt,
    isSuccess: posLoaded,
  } = useQuery({
    queryKey: ['scalping', 'positions', appMode],
    queryFn: () => tradingApi.getPositions(apiKey ?? ''),
    enabled: !!apiKey,
    refetchOnWindowFocus: true,
  })
  const { data: ordResp } = useQuery({
    queryKey: ['scalping', 'orders', appMode],
    queryFn: () => tradingApi.getOrders(apiKey ?? ''),
    enabled: !!apiKey,
    refetchOnWindowFocus: true,
  })
  const { data: trdResp, isSuccess: trdLoaded } = useQuery({
    queryKey: ['scalping', 'trades', appMode],
    queryFn: () => tradingApi.getTrades(apiKey ?? ''),
    enabled: !!apiKey,
    refetchOnWindowFocus: true,
  })
  const { data: trackedResp, isSuccess: trackedLoaded } = useQuery({
    queryKey: ['scalping', 'tracked', appMode],
    queryFn: () => scalpingApi.getTracked(),
  })

  const positions = useMemo(() => posResp?.data ?? [], [posResp])
  const orders = useMemo(() => ordResp?.data?.orders ?? [], [ordResp])
  const trades = useMemo(() => trdResp?.data ?? [], [trdResp])
  const trackedScope = useMemo(
    () => buildScalpingScopeKeySet(trackedResp?.data ?? []),
    [trackedResp]
  )
  const trackedKeys = trackedScope.keys

  const scopedOrders = useMemo(
    () =>
      orders.filter(
        (o) => isBookTimestampToday(o.timestamp) && isInScalpingScope(o, trackedKeys)
      ),
    [orders, trackedKeys]
  )

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastRefreshRef = useRef(0)
  const refreshBooks = useCallback(() => {
    const run = () => {
      lastRefreshRef.current = Date.now()
      queryClient.invalidateQueries({ queryKey: ['scalping', 'positions'] })
      queryClient.invalidateQueries({ queryKey: ['scalping', 'orders'] })
      queryClient.invalidateQueries({ queryKey: ['scalping', 'trades'] })
      queryClient.invalidateQueries({ queryKey: ['scalping', 'tracked'] })
    }
    const since = Date.now() - lastRefreshRef.current
    if (since >= REFRESH_THROTTLE_MS) {
      run()
    } else if (refreshTimerRef.current == null) {
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null
        run()
      }, REFRESH_THROTTLE_MS - since)
    }
  }, [queryClient])

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current != null) clearTimeout(refreshTimerRef.current)
    }
  }, [])

  useOrderEventRefresh(refreshBooks, { events: [...BOOK_EVENTS], delay: 150 })

  const symbols = useMemo(() => {
    const seen = new Set<string>()
    const list: Array<{ symbol: string; exchange: string }> = []
    const add = (symbol: string, exchangeName: string) => {
      const k = `${exchangeName}:${symbol}`
      if (!symbol || !exchangeName || seen.has(k)) return
      seen.add(k)
      list.push({ symbol, exchange: exchangeName })
    }
    if (underlyingSym && underlyingExch) add(underlyingSym, underlyingExch)
    if (activeOptLeg) add(activeOptLeg.symbol, activeOptLeg.exchange)
    if (chainOpen) {
      for (const r of chain) {
        if (r.ce?.symbol) add(r.ce.symbol, foExchange)
        if (r.pe?.symbol) add(r.pe.symbol, foExchange)
      }
    }
    for (const p of positions) {
      if (Number(p.quantity) !== 0) add(p.symbol, p.exchange)
    }
    return list
  }, [underlyingSym, underlyingExch, activeOptLeg, chainOpen, chain, foExchange, positions])

  const {
    data: marketData,
    isConnected,
    isAuthenticated,
    isFallbackMode,
  } = useMarketData({
    symbols,
    mode: 'Quote',
    enabled: symbols.length > 0,
  })

  const symbolsKey = useMemo(
    () => symbols.map((s) => `${s.exchange}:${s.symbol}`).join(','),
    [symbols]
  )
  const [mqMap, setMqMap] = useState<Map<string, QuotesData>>(new Map())
  const mqFetchedAtRef = useRef<number>(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on symbolsKey, chainOpen, and WS auth
  useEffect(() => {
    if (!apiKey || symbols.length === 0) return
    let cancelled = false
    const fetchMq = () => {
      if (document.hidden) return
      tradingApi
        .getMultiQuotes(apiKey, symbols)
        .then((resp) => {
          if (cancelled || resp.status !== 'success' || !resp.results) return
          const next = new Map<string, QuotesData>()
          for (const r of resp.results) {
            if (r.data) next.set(`${r.exchange}:${r.symbol}`, r.data)
          }
          mqFetchedAtRef.current = Date.now()
          setMqMap(next)
        })
        .catch(() => {})
    }
    fetchMq()
    if (isAuthenticated && !chainOpen)
      return () => {
        cancelled = true
      }
    const id = window.setInterval(fetchMq, chainOpen ? 4_000 : 30_000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [apiKey, symbolsKey, chainOpen, isAuthenticated])

  const getTick = useCallback(
    (symbol: string, exchangeName: string): TickView | undefined => {
      const key = `${exchangeName}:${symbol}`
      const entry = marketData.get(key)
      return mergeTick(
        entry?.data as TickView | undefined,
        entry?.lastUpdate,
        mqMap.get(key),
        Date.now(),
        TICK_STALE_MS,
        mqFetchedAtRef.current || undefined
      )
    },
    [marketData, mqMap]
  )

  const underlyingTick = getTick(underlyingSym, underlyingExch)
  const ceTick = ceLeg ? getTick(ceLeg.symbol, ceLeg.exchange) : undefined
  const peTick = peLeg ? getTick(peLeg.symbol, peLeg.exchange) : undefined
  const activeOptTick = activeOptSide === 'PE' ? peTick : ceTick

  const liveLtp = useCallback(
    (symbol: string, exchangeName: string): number | undefined =>
      getTick(symbol, exchangeName)?.ltp,
    [getTick]
  )

  const marketDataRef = useRef(marketData)
  const liveLtpRef = useRef(liveLtp)
  const predefConfig = {
    slOn: predefSlOn,
    slValue: predefSlValue,
    slUnit: predefSlUnit,
    tgtOn: predefTgtOn,
    tgtValue: predefTgtValue,
    tgtUnit: predefTgtUnit,
    trailStep: predefTrailStep,
  }
  const predefRef = useRef(predefConfig)
  useInsertionEffect(() => {
    marketDataRef.current = marketData
    liveLtpRef.current = liveLtp
    predefRef.current = predefConfig
  })

  const { oiProfile } = useOIProfile({
    underlying,
    foExchange,
    expiry,
    enabled: Boolean(showOiProfile),
  })

  const { slMap, setSL, clearSL, pruneClosedSLs } = useTrailingSL(appMode)
  const {
    riskGuard,
    isLocked: riskLocked,
    lockReason: riskLockReason,
    refreshRiskGuard,
  } = useScalpingRiskGuard(appMode)

  const fundsQuery = useQuery({
    queryKey: ['scalping', 'funds', appMode, apiKey],
    queryFn: async () => {
      if (!apiKey) return null
      const res = await tradingApi.getFunds(apiKey)
      const d = res.data as Record<string, unknown> | undefined
      if (!d) return null
      return {
        availablecash: Number(d.availablecash) || 0,
        utiliseddebits: Number(d.utiliseddebits) || 0,
        collateral: Number(d.collateral) || 0,
      }
    },
    enabled: drawerOpen && Boolean(apiKey),
    staleTime: 5_000,
    refetchOnWindowFocus: false,
  })

  const capitalBuyLegs = useMemo<CapitalBuyLeg[]>(() => {
    const out: CapitalBuyLeg[] = []
    if (ceLeg) {
      out.push({
        label: `${ceLeg.strike ?? ''} CE`.trim(),
        side: 'CE',
        symbol: ceLeg.symbol,
        exchange: ceLeg.exchange,
        ltp: ceTick?.ltp ?? null,
        lotsize: ceLeg.lotsize,
        selectedUnits: lots,
      })
    }
    if (peLeg) {
      out.push({
        label: `${peLeg.strike ?? ''} PE`.trim(),
        side: 'PE',
        symbol: peLeg.symbol,
        exchange: peLeg.exchange,
        ltp: peTick?.ltp ?? null,
        lotsize: peLeg.lotsize,
        selectedUnits: lots,
      })
    }
    return out
  }, [ceLeg, peLeg, ceTick?.ltp, peTick?.ltp, lots])
  const {
    triggerMap,
    setIndexTrigger,
    clearIndexTrigger,
    clearTriggersForLeg,
    clearAllIndexTriggers,
    pruneClosedTriggers,
  } = useIndexTrigger(appMode)
  const [indexTriggerOpen, setIndexTriggerOpen] = useState(false)
  const { entryMap, saveIndexEntry, deleteIndexEntry } = useIndexEntry(appMode)
  const [spotEntryOpen, setSpotEntryOpen] = useState(false)

  useEffect(() => {
    if (posResp?.status !== 'success') return
    const openKeys = new Set(
      positions
        .filter((p) => Number(p.quantity) !== 0)
        .map((p) => slKey(p.symbol, p.exchange, (p.product || '').toUpperCase()))
    )
    pruneClosedSLs(openKeys)
    pruneClosedTriggers(openKeys, posUpdatedAt)
  }, [posResp, posUpdatedAt, positions, pruneClosedSLs, pruneClosedTriggers])

  const positionRows = useMemo(
    () => buildPositionRows(positions, trades, slMap, liveLtp, trackedKeys),
    [positions, trades, slMap, liveLtp, trackedKeys]
  )
  const openPositionRows = useMemo(() => positionRows.filter((r) => r.netQty !== 0), [positionRows])
  const openPositionsCount = openPositionRows.length
  const sourcesReady = Boolean(
    apiKey &&
      posLoaded &&
      trdLoaded &&
      trackedLoaded &&
      posResp?.status === 'success' &&
      trdResp?.status === 'success' &&
      trackedResp?.status === 'success'
  )
  const displayMtm = useMemo(
    () =>
      buildScalpingDisplayMtm({
        positions,
        trades,
        trackedKeys,
        trackedScope,
        slMap,
        liveLtp,
        brokeragePerOrder: brokerageRate,
        sourcesReady,
        isToday: isBookTimestampToday,
      }),
    [
      positions,
      trades,
      trackedKeys,
      trackedScope,
      slMap,
      liveLtp,
      brokerageRate,
      sourcesReady,
    ]
  )

  const [slDialogTarget, setSlDialogTarget] = useState<SLTarget | null>(null)
  const slDialogOpen = slDialogTarget !== null
  const slDialogTick = slDialogTarget
    ? getTick(slDialogTarget.symbol, slDialogTarget.exchange)
    : undefined
  const slDialogPos = slDialogTarget
    ? positions.find(
        (p) =>
          p.symbol === slDialogTarget.symbol &&
          p.exchange === slDialogTarget.exchange &&
          (p.product || '').toUpperCase() === slDialogTarget.product.toUpperCase()
      )
    : undefined
  const slDialogEntry = Number(slDialogPos?.average_price) || slDialogTick?.ltp || 0
  const slDialogQty = slDialogPos ? Math.abs(Number(slDialogPos.quantity) || 0) : 0
  const slDialogSide: ScalpingAction =
    slDialogPos && (Number(slDialogPos.quantity) || 0) < 0 ? 'SELL' : 'BUY'
  const slDialogLeg: SelectedLeg | null = slDialogTarget
    ? {
        symbol: slDialogTarget.symbol,
        exchange: slDialogTarget.exchange,
        optionType: slDialogTarget.optionType,
        strike: 0,
        lotsize: 0,
        tickSize: 0,
      }
    : null
  const slDialogExisting = slDialogTarget
    ? findLegSL(slMap, slDialogTarget.symbol, slDialogTarget.exchange, slDialogTarget.product)
    : undefined

  const activeOptSL = activeOptLeg
    ? findLegSL(slMap, activeOptLeg.symbol, activeOptLeg.exchange, product)
    : undefined
  const activeOptPos = activeOptLeg
    ? (positionRows.find(
        (r) =>
          r.netQty !== 0 &&
          r.symbol === activeOptLeg.symbol &&
          r.exchange === activeOptLeg.exchange &&
          r.product === product
      ) ??
      positionRows.find(
        (r) =>
          r.netQty !== 0 && r.symbol === activeOptLeg.symbol && r.exchange === activeOptLeg.exchange
      ))
    : undefined
  const activeOptPosLine = toPositionLine(
    activeOptPos,
    activeOptPos
      ? findLegSL(slMap, activeOptPos.symbol, activeOptPos.exchange, activeOptPos.product)
      : activeOptSL,
    activeOptLeg?.tickSize
  )
  const activeOptEffectiveSL = activeOptPos
    ? findLegSL(slMap, activeOptPos.symbol, activeOptPos.exchange, activeOptPos.product)
    : activeOptSL

  const handleChartLevelUpdate = useCallback(
    (patch: { sl?: number; target?: number }) => {
      if (!activeOptLeg || !activeOptPos || activeOptPos.netQty === 0) return
      const ltp = liveLtpRef.current(activeOptLeg.symbol, activeOptLeg.exchange)
      const next = buildUpdatedSLFromDrag({
        leg: activeOptLeg,
        pos: activeOptPos,
        existing: activeOptEffectiveSL,
        patch,
        ltp,
      })
      setSL(next)
      const dec = priceDecimals(activeOptLeg.exchange)
      if (patch.sl !== undefined) {
        showToast.success(`SL set to ${patch.sl.toFixed(dec)}`, 'orders')
      } else if (patch.target !== undefined) {
        showToast.success(`Target set to ${patch.target.toFixed(dec)}`, 'orders')
      }
    },
    [activeOptLeg, activeOptPos, activeOptEffectiveSL, setSL]
  )

  const handleChartLevelClear = useCallback(
    (which: 'sl' | 'target') => {
      if (!activeOptEffectiveSL) return
      const result = clearLevelFromSL(activeOptEffectiveSL, which)
      if (result.action === 'delete') {
        clearSL(
          activeOptEffectiveSL.symbol,
          activeOptEffectiveSL.exchange,
          activeOptEffectiveSL.product
        )
      } else {
        setSL(result.next)
      }
      showToast.info(which === 'sl' ? 'Stop-loss cleared' : 'Target cleared', 'orders')
    },
    [activeOptEffectiveSL, clearSL, setSL]
  )

  const activeSpotTriggerItems: ScalpSpotTriggerItem[] = useMemo(() => {
    if (!underlyingSym || !underlyingExch) return []
    const posByKey = new Map(
      openPositionRows.map((p) => [legTriggerId(p.symbol, p.exchange, p.product), p])
    )
    const idxSym = underlyingSym.toUpperCase()
    const idxExch = underlyingExch.toUpperCase()
    const items: ScalpSpotTriggerItem[] = []
    for (const trig of Object.values(triggerMap)) {
      if (trig.symbol.toUpperCase() !== idxSym || trig.exchange.toUpperCase() !== idxExch) continue
      const key = legTriggerId(trig.legSymbol, trig.legExchange, trig.legProduct)
      const pos = posByKey.get(key)
      items.push({
        key,
        shortLabel: shortLegLabel(pos?.symbol ?? trig.legSymbol),
        high: trig.highTarget,
        low: trig.lowStop,
        refSpotPrice: trig.entrySpotPrice,
        bias: pos
          ? inferPositionSpotBias(pos)
          : inferPositionSpotBias({
              symbol: trig.legSymbol,
              netQty: trig.legSide === 'SELL' ? -1 : 1,
            }),
      })
    }
    return items
  }, [underlyingSym, underlyingExch, openPositionRows, triggerMap])

  const handleIndexTriggerDragUpdate = useCallback(
    (key: string, patch: { high?: number; low?: number }) => {
      if (!underlyingSym || !underlyingExch) return
      const pos = openPositionRows.find(
        (p) => legTriggerId(p.symbol, p.exchange, p.product) === key
      )
      const fallback = Object.values(triggerMap).find(
        (t) =>
          t.symbol.toUpperCase() === underlyingSym.toUpperCase() &&
          t.exchange.toUpperCase() === underlyingExch.toUpperCase() &&
          legTriggerId(t.legSymbol, t.legExchange, t.legProduct) === key
      )
      const legSymbol = pos?.symbol ?? fallback?.legSymbol
      const legExchange = pos?.exchange ?? fallback?.legExchange
      const legProduct = pos?.product ?? fallback?.legProduct
      if (!legSymbol || !legExchange || !legProduct) return
      const tKey = indexTriggerKey(
        underlyingSym,
        underlyingExch,
        legSymbol,
        legExchange,
        legProduct
      )
      const existing = triggerMap[tKey]
      const nextHigh = patch.high !== undefined ? patch.high : (existing?.highTarget ?? null)
      const nextLow = patch.low !== undefined ? patch.low : (existing?.lowStop ?? null)
      setIndexTrigger({
        symbol: underlyingSym,
        exchange: underlyingExch,
        legSymbol,
        legExchange,
        legProduct,
        legSide: pos ? (pos.netQty < 0 ? 'SELL' : 'BUY') : (existing?.legSide ?? 'BUY'),
        highTarget: nextHigh,
        lowStop: nextLow,
        entrySpotPrice: existing?.entrySpotPrice,
      })
      const dec = priceDecimals(underlyingExch)
      const label = shortLegLabel(legSymbol)
      if (patch.high !== undefined) {
        showToast.success(`${label} Spot ≥ ${patch.high.toFixed(dec)}`, 'orders')
      } else if (patch.low !== undefined) {
        showToast.success(`${label} Spot ≤ ${patch.low.toFixed(dec)}`, 'orders')
      }
    },
    [underlyingSym, underlyingExch, openPositionRows, triggerMap, setIndexTrigger]
  )

  const handleIndexTriggerClear = useCallback(
    (key: string, which: 'high' | 'low') => {
      if (!underlyingSym || !underlyingExch) return
      const trig = Object.values(triggerMap).find(
        (t) =>
          t.symbol.toUpperCase() === underlyingSym.toUpperCase() &&
          t.exchange.toUpperCase() === underlyingExch.toUpperCase() &&
          legTriggerId(t.legSymbol, t.legExchange, t.legProduct) === key
      )
      if (!trig) return
      const nextHigh = which === 'high' ? null : trig.highTarget
      const nextLow = which === 'low' ? null : trig.lowStop
      if (nextHigh == null && nextLow == null) {
        clearIndexTrigger(
          trig.symbol,
          trig.exchange,
          trig.legSymbol,
          trig.legExchange,
          trig.legProduct
        )
      } else {
        setIndexTrigger({
          ...trig,
          highTarget: nextHigh,
          lowStop: nextLow,
        })
      }
      showToast.info(`${shortLegLabel(trig.legSymbol)} spot level cleared`, 'orders')
    },
    [underlyingSym, underlyingExch, triggerMap, clearIndexTrigger, setIndexTrigger]
  )

  const activeSpotEntries = useMemo(() => {
    if (!underlyingSym || !underlyingExch) return []
    const idxSym = underlyingSym.toUpperCase()
    const idxExch = underlyingExch.toUpperCase()
    return Object.values(entryMap).filter(
      (e) => e.symbol.toUpperCase() === idxSym && e.exchange.toUpperCase() === idxExch
    )
  }, [underlyingSym, underlyingExch, entryMap])

  const activeSpotEntryItems: ScalpSpotEntryItem[] = useMemo(
    () =>
      activeSpotEntries.map((e) => ({
        entryId: e.entryId,
        optionType: e.optionType,
        lots: e.lots,
        triggerPrice: e.triggerPrice,
        triggerDir: e.triggerDir,
        slPrice: e.slPrice,
        tpPrice: e.tpPrice,
      })),
    [activeSpotEntries]
  )

  const handleSpotEntryDragUpdate = useCallback(
    (
      entryId: string,
      patch: {
        triggerPrice?: number
        triggerDir?: 'above' | 'below'
        slPrice?: number | null
        tpPrice?: number | null
      }
    ) => {
      const existing = entryMap[entryId]
      if (!existing) return
      const next: IndexEntryState = {
        ...existing,
        triggerPrice: patch.triggerPrice !== undefined ? patch.triggerPrice : existing.triggerPrice,
        triggerDir: patch.triggerDir !== undefined ? patch.triggerDir : existing.triggerDir,
        slPrice: patch.slPrice !== undefined ? patch.slPrice : existing.slPrice,
        tpPrice: patch.tpPrice !== undefined ? patch.tpPrice : existing.tpPrice,
      }
      saveIndexEntry(next)
      const dec = priceDecimals(existing.exchange)
      if (patch.triggerPrice !== undefined) {
        showToast.success(
          `Buy ATM ${existing.optionType} ${next.triggerDir === 'above' ? '≥' : '≤'} ${next.triggerPrice.toFixed(dec)}`,
          'orders'
        )
      } else if (patch.slPrice !== undefined && patch.slPrice != null) {
        showToast.success(`Pre-SL set to ${patch.slPrice.toFixed(dec)}`, 'orders')
      } else if (patch.tpPrice !== undefined && patch.tpPrice != null) {
        showToast.success(`Pre-TP set to ${patch.tpPrice.toFixed(dec)}`, 'orders')
      }
    },
    [entryMap, saveIndexEntry]
  )

  const handleSpotEntryClear = useCallback(
    (entryId: string, which: 'entry' | 'sl' | 'tp') => {
      const existing = entryMap[entryId]
      if (!existing) return
      if (which === 'entry') {
        deleteIndexEntry(entryId)
        showToast.info(`Buy ATM ${existing.optionType} auto-entry cancelled`, 'orders')
        return
      }
      saveIndexEntry({
        ...existing,
        slPrice: which === 'sl' ? null : existing.slPrice,
        tpPrice: which === 'tp' ? null : existing.tpPrice,
      })
      showToast.info(which === 'sl' ? 'Pre-SL cleared' : 'Pre-TP cleared', 'orders')
    },
    [entryMap, deleteIndexEntry, saveIndexEntry]
  )

  const handlePickEntryPrice = useCallback(
    (price: number) => {
      if (riskLocked) {
        showToast.error(
          `Trading locked for today: ${riskLockReason || 'Daily risk limit reached'}`,
          'orders'
        )
        setArmedEntryPick(null)
        return
      }
      if (!armedEntryPick || !underlyingSym || !underlyingExch || !expiry) return
      const spot = underlyingTick?.ltp
      const rounded = Math.round(price * 20) / 20
      const dir: 'above' | 'below' = spot != null && rounded < spot ? 'below' : 'above'
      const opt = armedEntryPick.optionType
      const sl =
        armedEntryPick.slPts > 0
          ? Math.round(
              Math.max(
                0.05,
                opt === 'CE' ? rounded - armedEntryPick.slPts : rounded + armedEntryPick.slPts
              ) * 20
            ) / 20
          : null
      const tp =
        armedEntryPick.tpPts > 0
          ? Math.round(
              Math.max(
                0.05,
                opt === 'CE' ? rounded + armedEntryPick.tpPts : rounded - armedEntryPick.tpPts
              ) * 20
            ) / 20
          : null
      saveIndexEntry({
        entryId: newEntryId(),
        symbol: underlyingSym,
        exchange: underlyingExch,
        foExchange,
        expiry,
        optionType: opt,
        product,
        lots,
        triggerPrice: rounded,
        triggerDir: dir,
        slPrice: sl,
        tpPrice: tp,
      })
      setArmedEntryPick(null)
      const dec = priceDecimals(underlyingExch)
      showToast.success(
        `BUY ${lots}x ATM ${opt} if Spot ${dir === 'above' ? '≥' : '≤'} ${rounded.toFixed(dec)}`,
        'orders'
      )
    },
    [
      armedEntryPick,
      underlyingSym,
      underlyingExch,
      expiry,
      underlyingTick?.ltp,
      foExchange,
      product,
      lots,
      saveIndexEntry,
      riskLocked,
      riskLockReason,
    ]
  )

  const openLegSL = (leg: SelectedLeg | null, prodOverride?: ScalpingProduct) => {
    if (leg) setSlDialogTarget({ ...leg, product: prodOverride ?? product })
  }

  const lastFireRef = useRef(0)

  const attachPredefinedSL = useCallback(
    (leg: SelectedLeg, action: ScalpingAction, quantity: number, prod: ScalpingProduct) => {
      const ltp =
        liveLtpRef.current(leg.symbol, leg.exchange) ??
        marketDataRef.current.get(`${leg.exchange}:${leg.symbol}`)?.data?.ltp
      if (!ltp || ltp <= 0) return
      const next = buildPredefinedSLState({
        leg,
        action,
        quantity,
        product: prod,
        ltp,
        cfg: predefRef.current,
      })
      if (next) setSL(next)
    },
    [setSL]
  )

  const submitOrder = useCallback(
    async (leg: SelectedLeg | null, action: ScalpingAction) => {
      if (riskLocked) {
        triggerScalpCue('error')
        showToast.error(
          `Account locked for today: ${riskLockReason || 'Daily risk limit reached'}`,
          'orders'
        )
        return
      }
      if (!armed) {
        triggerScalpCue('error')
        showToast.error('Open ••• → Trading to enable one-click trading', 'orders')
        return
      }
      if (!leg) {
        showToast.error('No strike selected', 'orders')
        return
      }
      if (!leg.lotsize) {
        showToast.error('Lot size unavailable for contract', 'orders')
        return
      }
      const orderPendingKey = `${leg.exchange}:${leg.symbol}:${action}`
      if (orderPendingRef.current.has(orderPendingKey)) return
      const now = Date.now()
      if (now - lastFireRef.current < ORDER_COOLDOWN_MS) return
      lastFireRef.current = now

      orderPendingRef.current.add(orderPendingKey)
      setPendingOrderKeys(new Set(orderPendingRef.current))
      const quantity = lots * leg.lotsize
      const legLtp =
        liveLtpRef.current(leg.symbol, leg.exchange) ??
        marketDataRef.current.get(`${leg.exchange}:${leg.symbol}`)?.data?.ltp
      try {
        const res = await scalpingApi.placeOrder({
          symbol: leg.symbol,
          exchange: leg.exchange,
          action,
          quantity,
          product,
          lots,
          ltp: legLtp != null && legLtp > 0 ? legLtp : undefined,
        })
        if (res.status === 'success') {
          triggerScalpCue('entry')
          attachPredefinedSL(leg, action, quantity, product)
          void refreshRiskGuard()
        } else {
          triggerScalpCue('error')
          if (appMode === 'live') {
            showToast.error(res.message ?? 'Order rejected', 'orders')
          }
        }
      } catch (e) {
        triggerScalpCue('error')
        const err = e as { response?: { status?: number } }
        if (err.response?.status === 403) {
          void refreshRiskGuard()
        }
        const handledGlobally = appMode === 'analyzer' && !!err.response
        if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
      } finally {
        orderPendingRef.current.delete(orderPendingKey)
        setPendingOrderKeys(new Set(orderPendingRef.current))
      }
    },
    [
      armed,
      lots,
      product,
      appMode,
      attachPredefinedSL,
      refreshRiskGuard,
      riskLocked,
      riskLockReason,
    ]
  )

  const doCloseAll = useCallback(async () => {
    if (closingAllRef.current) return
    closingAllRef.current = true
    setClosingAll(true)
    try {
      const res = await scalpingApi.closeAll()
      if (res.status === 'success') {
        triggerScalpCue('exit')
        for (const sl of Object.values(slMap)) {
          clearSL(sl.symbol, sl.exchange, sl.product)
        }
        clearAllIndexTriggers()
      } else {
        triggerScalpCue('error')
        if (appMode === 'live') {
          showToast.error(res.message ?? 'Close all failed', 'orders')
        }
      }
    } catch (e) {
      triggerScalpCue('error')
      const handledGlobally = appMode === 'analyzer' && !!(e as { response?: unknown }).response
      if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
    } finally {
      closingAllRef.current = false
      setClosingAll(false)
    }
    refreshBooks()
  }, [refreshBooks, appMode, slMap, clearSL, clearAllIndexTriggers])

  const doCancelAll = useCallback(async () => {
    if (!window.confirm('Cancel ALL open broker orders, including other strategies?')) return
    try {
      const res = await scalpingApi.cancelAll()
      if (res.status !== 'success' && appMode === 'live') {
        showToast.error(res.message ?? 'Cancel all failed', 'orders')
      }
    } catch (e) {
      const handledGlobally = appMode === 'analyzer' && !!(e as { response?: unknown }).response
      if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
    }
    refreshBooks()
  }, [refreshBooks, appMode])

  const doCloseRow = useCallback(
    async (row: ScalpingPositionRow) => {
      if (row.netQty === 0) return
      const legKey = `${row.exchange}:${row.symbol}:${row.product}`
      if (closingAllRef.current || closingKeysRef.current.has(legKey)) return
      closingKeysRef.current.add(legKey)
      setClosingKeys(new Set(closingKeysRef.current))
      const action: ScalpingAction = row.netQty > 0 ? 'SELL' : 'BUY'
      try {
        const res = await scalpingApi.closeLeg({
          symbol: row.symbol,
          exchange: row.exchange,
          action,
          quantity: Math.abs(row.netQty),
          product: row.product,
        })
        if (res.status === 'success') {
          triggerScalpCue('exit')
          clearSL(row.symbol, row.exchange, row.product)
          clearTriggersForLeg(row.symbol, row.exchange, row.product)
        } else {
          triggerScalpCue('error')
          if (appMode === 'live') {
            showToast.error(res.message ?? 'Close failed', 'orders')
          }
        }
      } catch (e) {
        triggerScalpCue('error')
        const handledGlobally = appMode === 'analyzer' && !!(e as { response?: unknown }).response
        if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
      } finally {
        closingKeysRef.current.delete(legKey)
        setClosingKeys(new Set(closingKeysRef.current))
      }
      refreshBooks()
    },
    [refreshBooks, appMode, clearSL, clearTriggersForLeg]
  )

  const doCloseHalf = useCallback(
    async (row: ScalpingPositionRow) => {
      if (row.netQty === 0) return
      const legKey = `${row.exchange}:${row.symbol}:${row.product}`
      if (closingAllRef.current || closingKeysRef.current.has(legKey)) return
      closingKeysRef.current.add(legKey)
      setClosingKeys(new Set(closingKeysRef.current))
      const action: ScalpingAction = row.netQty > 0 ? 'SELL' : 'BUY'
      try {
        const res = await scalpingApi.closeLeg({
          symbol: row.symbol,
          exchange: row.exchange,
          action,
          quantity: Math.abs(row.netQty),
          product: row.product,
          half: true,
        })
        if (res.status === 'success') {
          triggerScalpCue('exit')
        } else {
          triggerScalpCue('error')
          if (appMode === 'live') {
            showToast.error(res.message ?? 'Half exit failed', 'orders')
          }
        }
      } catch (e) {
        triggerScalpCue('error')
        const handledGlobally = appMode === 'analyzer' && !!(e as { response?: unknown }).response
        if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
      } finally {
        closingKeysRef.current.delete(legKey)
        setClosingKeys(new Set(closingKeysRef.current))
      }
      refreshBooks()
    },
    [refreshBooks, appMode]
  )

  const lotSizeForRow = useCallback(
    (row: ScalpingPositionRow): number | null => {
      const sym = row.symbol.toUpperCase()
      for (const strikeRow of chain) {
        if (strikeRow.ce?.symbol?.toUpperCase() === sym && strikeRow.ce.lotsize) {
          return strikeRow.ce.lotsize
        }
        if (strikeRow.pe?.symbol?.toUpperCase() === sym && strikeRow.pe.lotsize) {
          return strikeRow.pe.lotsize
        }
      }
      if (ceLeg?.symbol.toUpperCase() === sym && ceLeg.lotsize) return ceLeg.lotsize
      if (peLeg?.symbol.toUpperCase() === sym && peLeg.lotsize) return peLeg.lotsize
      return null
    },
    [chain, ceLeg, peLeg]
  )

  const doBreakevenSL = useCallback(
    (row: ScalpingPositionRow) => {
      if (row.netQty === 0 || row.avgPrice <= 0) return
      const side: ScalpingAction = row.netQty > 0 ? 'BUY' : 'SELL'
      const dec = priceDecimals(row.exchange)
      const tickStep = dec >= 4 ? 0.0025 : 0.05
      const scale = Math.round(1 / tickStep)
      const bePrice = Math.max(tickStep, Math.round(row.avgPrice * scale) / scale)
      const existing = findLegSL(slMap, row.symbol, row.exchange, row.product)
      const live = row.ltp > 0 ? row.ltp : bePrice
      setSL({
        symbol: row.symbol,
        exchange: row.exchange,
        product: (row.product || 'NRML') as ScalpingProduct,
        side,
        entry: row.avgPrice,
        quantity: Math.abs(row.netQty),
        initialSl: bePrice,
        trailingEnabled: existing?.trailingEnabled ?? false,
        trailingStep: existing?.trailingStep ?? 0,
        highestPrice:
          side === 'BUY' ? Math.max(row.avgPrice, live) : (existing?.highestPrice ?? row.avgPrice),
        lowestPrice:
          side === 'SELL' ? Math.min(row.avgPrice, live) : (existing?.lowestPrice ?? row.avgPrice),
        currentSl: bePrice,
        target: existing?.target ?? 0,
        active: true,
      })
      triggerScalpCue('be')
      showToast.success(`SL moved to breakeven (${bePrice.toFixed(dec)})`, 'orders')
    },
    [slMap, setSL]
  )

  const handleSoundEnabledChange = useCallback((on: boolean) => {
    setSoundEnabled(on)
    saveScalpFeedbackEnabled(on)
  }, [])

  // In split view a maximized Spot chart still has an option selected underneath.
  const visibleSide = maximizedPane === 'INDEX' ? 'INDEX' : activeSide
  const handleSelectSide = (side: ActiveChartSide) => {
    setChainOpen(false)
    if (side === visibleSide) return
    setDrawTool(null)
    setArmedEntryPick(null)
    if (maximizedPane) {
      setMaximizedPane(side === 'INDEX' ? 'INDEX' : 'OPTION')
      if (side === 'INDEX' && layoutMode === 'split') return
    } else if (side === 'INDEX') {
      setLayoutMode('single')
    }
    setActiveSide(side)
  }

  const handleCycleLayout = () => {
    if (layoutMode === 'single' && activeSide === 'INDEX') setActiveSide('CE')
    setLayoutMode(layoutMode === 'split' ? 'single' : 'split')
  }

  const stepActiveStrike = (delta: -1 | 1) => {
    if (chain.length === 0) return
    const cur = activeOptSide === 'PE' ? peStrike : ceStrike
    const setter = activeOptSide === 'PE' ? setPeStrike : setCeStrike
    const idx = chain.findIndex((r) => String(r.strike) === cur)
    const base = idx >= 0 ? idx : Math.floor(chain.length / 2)
    const next = Math.max(0, Math.min(chain.length - 1, base + delta))
    setter(String(chain[next].strike))
  }

  const snapActiveToAtm = () => {
    if (chainResp?.atm_strike == null) return
    const atm = String(chainResp.atm_strike)
    if (activeOptSide === 'PE') setPeStrike(atm)
    else setCeStrike(atm)
  }

  const splitMode = layoutMode === 'split'
  const showIndexChart =
    splitMode || (layoutMode === 'single' && activeSide === 'INDEX') || maximizedPane === 'INDEX'
  const showOptionChart = splitMode || activeSide !== 'INDEX' || maximizedPane === 'OPTION'

  const lotSize = ceLeg?.lotsize || peLeg?.lotsize || 0
  const ceQty = lots * (ceLeg?.lotsize || 0)
  const peQty = lots * (peLeg?.lotsize || 0)

  const spotDec = priceDecimals(underlyingExch)
  const optDec = priceDecimals(activeOptLeg?.exchange ?? foExchange)

  const feed = isFallbackMode
    ? 'Polling'
    : isAuthenticated
      ? 'Connected'
      : isConnected
        ? 'Connecting'
        : 'Offline'
  const sandbox = appMode === 'analyzer'
  const timeframeControl = (
    <fieldset aria-label="Chart timeframe" className="ms-segments">
      {CHART_TIMEFRAMES.map((tf) => (
        <button key={tf} type="button" aria-pressed={tf === chartTf} onClick={() => setChartTf(tf)}>
          {tf}
        </button>
      ))}
    </fieldset>
  )

  // Render once, in the first visible pane. The order dock never changes with the chart layout.
  const spotChange = underlyingTick?.change_percent
  const withToolsClosed = (action: () => void) => () => {
    setToolsOpen(false)
    action()
  }
  const instrumentButton = (
    <button
      type="button"
      className="mc-symbol"
      data-long={underlying.length > 6 || undefined}
      onClick={() => {
        setChainOpen(false)
        openConfig()
      }}
      aria-label={`${underlying} ${expiry} ${product}, instrument settings and timeframe, feed ${feed}`}
      title={`${underlying} · ${expiry} · ${product} · ${sandbox ? 'Sandbox' : 'Live'} · Feed: ${feed}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ring-2 ring-white/10 ${feed === 'Connected' ? 'bg-[#10B981]' : feed === 'Offline' ? 'bg-[#FF7373]' : 'bg-[#FFB95F]'}`}
      />
      <strong className="truncate">{underlying}</strong>
      <span className="mc-timeframe">{chartTf}</span>
      <ChevronDown size={11} className="shrink-0" />
    </button>
  )
  const chartSwitch = (
    <MobileChartSwitch
      active={visibleSide}
      onSelect={handleSelectSide}
      chainOpen={chainOpen}
      onToggleChain={() => setChainOpen((open) => !open)}
    />
  )
  const toolsButton = (
    <button
      type="button"
      className="mc-tools"
      aria-label="Chart tools"
      aria-haspopup="dialog"
      aria-expanded={toolsOpen}
      onClick={() => {
        setChainOpen(false)
        setToolsOpen(true)
      }}
    >
      <Ellipsis size={16} />
    </button>
  )

  return (
    <div className="mx-auto flex h-[100dvh] max-h-[100dvh] w-full max-w-md flex-col overflow-hidden border-x border-[#2D3137] bg-[#10141A] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-[#DFE2EB] select-none landscape:max-w-none">
      <RiskLockBanner riskGuard={riskGuard} compact />

      {/* Body Wrapper: Vertical in Portrait, Edge-Rail Beside Charts in Landscape */}
      <div className="flex flex-1 min-h-0 flex-col landscape:flex-row">
        {/* Main Chart Stage + Linked Floating Option Chain Overlay (Zero outer padding for max candles) */}
        <main
          className={`relative flex-1 min-w-0 min-h-0 flex flex-col gap-px overflow-hidden bg-[#2D3137] ${
            splitMode ? 'landscape:grid landscape:grid-cols-2' : ''
          }`}
        >
          {chainOpen && (
            <section
              id="mobile-option-chain"
              aria-label="Option chain strike and LTP"
              className={`flex max-h-[72%] flex-col overflow-hidden rounded border border-[#2D3137] bg-[#181C22] shadow-2xl ${
                maximizedPane
                  ? 'fixed inset-x-1.5 top-[calc(env(safe-area-inset-top)+38px)] z-[60]'
                  : 'absolute inset-x-1.5 top-9 z-20'
              }`}
            >
              <div className="grid grid-cols-3 items-center border-b border-[#2D3137] bg-[#1C2026] px-1 py-1 text-center">
                <span className="text-[11px] font-semibold text-[#4EDEA3]">CALL LTP</span>
                <span className="text-[11px] font-semibold text-[#86948A]">STRIKE</span>
                <div className="flex items-center justify-end gap-1">
                  <span className="text-[11px] font-semibold text-[#93C5FD]">PUT LTP</span>
                  <button
                    type="button"
                    aria-label="Close chain"
                    onClick={() => setChainOpen(false)}
                    className="inline-flex size-8 items-center justify-center text-[#A3AEBB] hover:text-[#DFE2EB]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#2D3137] overflow-y-auto overscroll-contain">
                {chain.map((r) => {
                  const isAtm = chainResp?.atm_strike === r.strike
                  const isSelectedCe = String(r.strike) === ceStrike && activeSide === 'CE'
                  const isSelectedPe = String(r.strike) === peStrike && activeSide === 'PE'
                  const cTick = r.ce?.symbol ? getTick(r.ce.symbol, foExchange) : undefined
                  const pTick = r.pe?.symbol ? getTick(r.pe.symbol, foExchange) : undefined
                  const cLtp = cTick?.ltp ?? (r.ce?.ltp && r.ce.ltp > 0 ? r.ce.ltp : undefined)
                  const pLtp = pTick?.ltp ?? (r.pe?.ltp && r.pe.ltp > 0 ? r.pe.ltp : undefined)

                  return (
                    <div
                      key={r.strike}
                      ref={
                        isSelectedCe || isSelectedPe || (activeSide === 'INDEX' && isAtm)
                          ? selectedRow
                          : undefined
                      }
                      className={`grid grid-cols-3 items-center text-center ${
                        isAtm ? 'bg-[#3C4A42]/20' : ''
                      }`}
                    >
                      <button
                        type="button"
                        aria-label={`Select ${r.strike} CE`}
                        onClick={() => {
                          setCeStrike(String(r.strike))
                          handleSelectSide('CE')
                        }}
                        className={`py-2 font-mono text-xs tabular-nums transition-colors ${
                          isSelectedCe
                            ? 'border border-[#4EDEA3] bg-[#3C4A42] font-bold text-[#4EDEA3]'
                            : 'text-[#4EDEA3] hover:bg-[#262A31]'
                        }`}
                      >
                        {cLtp != null ? cLtp.toFixed(2) : '—'}
                      </button>
                      <span
                        className={`bg-[#0A0E14] py-2 font-mono text-xs tabular-nums ${
                          isAtm ? 'font-bold text-[#FFB95F]' : 'text-[#BBCABF]'
                        }`}
                      >
                        {r.strike}
                        {isAtm ? ' ATM' : ''}
                      </span>
                      <button
                        type="button"
                        aria-label={`Select ${r.strike} PE`}
                        onClick={() => {
                          setPeStrike(String(r.strike))
                          handleSelectSide('PE')
                        }}
                        className={`py-2 font-mono text-xs tabular-nums transition-colors ${
                          isSelectedPe
                            ? 'border border-[#60A5FA] bg-[#17479B] font-bold text-[#E6F2FF]'
                            : 'text-[#93C5FD] hover:bg-[#262A31]'
                        }`}
                      >
                        {pLtp != null ? pLtp.toFixed(2) : '—'}
                      </button>
                    </div>
                  )
                })}
                {chain.length === 0 && (
                  <div className="py-6 text-center text-xs text-[#86948A]">
                    Loading option chain…
                  </div>
                )}
              </div>
            </section>
          )}

          <Suspense
            fallback={
              <div className="relative flex-1 bg-[#10141A]">
                <div className="mc-overlay mc-top">
                  <div className="mc-controls">
                    {instrumentButton}
                    {chartSwitch}
                    {toolsButton}
                  </div>
                </div>
              </div>
            }
          >
            {/* Chart 1: Index (Portrait 2-Chart hides redundant top time axis; header floats inside canvas) */}
            {showIndexChart && (
              <section
                aria-label={`${underlying} index chart`}
                className={
                  maximizedPane === 'INDEX'
                    ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#10141A] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]'
                    : `relative flex min-h-0 flex-col overflow-hidden bg-[#10141A] ${
                        splitMode ? 'flex-[42] landscape:flex-none' : 'flex-1'
                      }`
                }
              >
                {!maximizedPane && (
                  <div className="mc-overlay mc-top">
                    <div
                      className="mc-controls"
                      data-chart-controls="spot"
                      data-alerts={
                        activeSpotEntries.length + activeSpotTriggerItems.length > 0 || undefined
                      }
                    >
                      {instrumentButton}
                      {chartSwitch}
                      {underlyingTick?.ltp != null && (
                        <span className="mc-quote">
                          {underlyingTick.ltp.toFixed(spotDec)}
                          {spotChange != null && (
                            <span
                              className={
                                spotChange < 0
                                  ? 'text-[#ff8995]'
                                  : spotChange > 0
                                    ? 'text-[#64e3bf]'
                                    : ''
                              }
                            >
                              {spotChange > 0 ? '+' : ''}
                              {spotChange.toFixed(2)}%
                            </span>
                          )}
                        </span>
                      )}
                      {activeSpotEntries.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSpotEntryOpen(true)}
                          disabled={!underlyingSym || !expiry || riskLocked}
                          aria-label="Spot auto-entry"
                          title="Set Spot Auto-Entry (Buy ATM CE / PE)"
                          className="gap-1 text-[#7DD3FC]"
                        >
                          <TrendingUp size={13} />
                          <small>{activeSpotEntries.length}</small>
                        </button>
                      )}
                      {(activeSpotTriggerItems.length > 0 || openPositionsCount > 0) && (
                        <button
                          type="button"
                          onClick={() => setIndexTriggerOpen(true)}
                          disabled={!underlyingSym || openPositionsCount === 0}
                          aria-label="Spot SL/TP"
                          title={
                            activeSpotTriggerItems.length > 0
                              ? 'Spot SL/TP active — tap to adjust'
                              : 'Set Spot SL/TP for open positions'
                          }
                          className={`gap-1 ${
                            activeSpotTriggerItems.length > 0 ? 'text-[#4EDEA3]' : 'text-[#FFB95F]'
                          }`}
                        >
                          <Shield size={13} />
                          {activeSpotTriggerItems.length > 0 && (
                            <small>{activeSpotTriggerItems.length}</small>
                          )}
                        </button>
                      )}
                      {toolsButton}
                    </div>
                  </div>
                )}
                <div className="relative flex-1 min-h-0">
                  {maximizedPane === 'INDEX' && (
                    <div className="mc-full">
                      <div className="mc-controls">{chartSwitch}</div>
                      <ChartDrawToolbar
                        title={underlying || 'INDEX'}
                        ltpText={
                          underlyingTick?.ltp != null
                            ? underlyingTick.ltp.toFixed(spotDec)
                            : undefined
                        }
                        activeTool={drawTool}
                        onSelectTool={(t) => {
                          setArmedEntryPick(null)
                          setDrawTool(t)
                        }}
                        onUndo={() => indexDrawApiRef.current?.undo()}
                        onClearDrawings={() => indexDrawApiRef.current?.clearAll()}
                        onExitMaximize={exitFullscreenPane}
                        compact
                        isIndexPane
                        armedEntryOption={armedEntryPick?.optionType ?? null}
                        onToggleArmEntry={(opt) => {
                          setDrawTool(null)
                          setArmedEntryPick((cur) =>
                            cur?.optionType === opt
                              ? null
                              : { optionType: opt, slPts: 25, tpPts: 50 }
                          )
                        }}
                        onOpenEntryDialog={() => {
                          if (riskLocked) {
                            showToast.error(
                              `Account locked for today: ${riskLockReason || 'Daily risk limit reached'}`,
                              'orders'
                            )
                            return
                          }
                          setSpotEntryOpen(true)
                        }}
                        onOpenSpotTriggers={() => setIndexTriggerOpen(true)}
                        hasOpenPositions={openPositionsCount > 0}
                        pendingEntriesCount={activeSpotEntries.length}
                        activeSpotTriggersCount={activeSpotTriggerItems.length}
                        showIndexLevels={showIndexLevels}
                        onToggleIndexLevels={() => setShowIndexLevels((v) => !v)}
                        showOiProfile={showOiProfile}
                        onToggleOiProfile={() => setShowOiProfile((v) => !v)}
                      />
                    </div>
                  )}
                  {maximizedPane === 'INDEX' && !isLandscape && (
                    <div className="pointer-events-none absolute bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#2D3137] bg-[#10141A]/85 px-2.5 py-0.5 font-mono text-[10px] text-[#86948A] backdrop-blur-sm">
                      Rotate device sideways if orientation stays portrait
                    </div>
                  )}
                  {armedEntryPick && (
                    <div className="pointer-events-auto absolute left-1/2 top-12 z-20 flex -translate-x-1/2 items-center gap-2 rounded border border-[#38BDF8] bg-[#0C4A6E]/90 px-2 py-0.5 font-mono text-[10px] text-[#E0F2FE] shadow-lg">
                      <span>Tap chart to drop BUY {armedEntryPick.optionType}</span>
                      <button
                        type="button"
                        onClick={() => setArmedEntryPick(null)}
                        className="rounded bg-[#1E293B] px-1 py-0.5 text-[9px]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <ScalpChart
                    symbol={underlyingSym}
                    exchange={underlyingExch}
                    interval={chartTf}
                    title={underlying}
                    showOhlc={false}
                    hideLegend
                    compact
                    priceAxisWidth={46}
                    hideTimeAxis={maximizedPane === null && splitMode && !isLandscape}
                    themeId={chartTheme}
                    linkGroup={maximizedPane === null && splitMode ? chartLinkGroup : null}
                    alignNonce={alignNonce}
                    spotTriggers={activeSpotTriggerItems}
                    onUpdateSpotTrigger={
                      openPositionsCount > 0 || activeSpotTriggerItems.length > 0
                        ? handleIndexTriggerDragUpdate
                        : undefined
                    }
                    onClearSpotTrigger={
                      openPositionsCount > 0 || activeSpotTriggerItems.length > 0
                        ? handleIndexTriggerClear
                        : undefined
                    }
                    spotEntries={activeSpotEntryItems}
                    onUpdateSpotEntry={handleSpotEntryDragUpdate}
                    onClearSpotEntry={handleSpotEntryClear}
                    armedEntryPick={armedEntryPick !== null}
                    onPickEntryPrice={handlePickEntryPrice}
                    enableDrawings={maximizedPane === 'INDEX'}
                    activeDrawTool={maximizedPane === 'INDEX' ? drawTool : null}
                    onDrawToolChange={setDrawTool}
                    drawApiRef={indexDrawApiRef}
                    showIndexLevels={showIndexLevels}
                    prevClose={mqMap.get(`${underlyingExch}:${underlyingSym}`)?.prev_close ?? null}
                    showOiProfile={showOiProfile}
                    oiProfile={oiProfile}
                    onInvalidLevel={(msg) => showToast.error(msg, 'orders')}
                  />
                </div>
              </section>
            )}

            {/* Chart 2: Active CE or PE Option (Edge-to-edge + Floating HUD inside canvas) */}
            {showOptionChart && (
              <section
                aria-label="Option contract chart"
                className={
                  maximizedPane === 'OPTION'
                    ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#10141A] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]'
                    : `relative flex min-h-0 flex-col overflow-hidden bg-[#10141A] ${
                        activeOptPos ? 'ring-1 ring-inset ring-[#10B981]/60' : ''
                      } ${splitMode ? 'flex-[58] landscape:flex-none' : 'flex-1'}`
                }
              >
                {!maximizedPane && (
                  <div className={showIndexChart ? 'mc-overlay' : 'mc-overlay mc-top'}>
                    <div
                      className="mc-controls mc-option"
                      data-chart-controls="strike"
                      data-position={!!activeOptPos}
                      data-combined={!showIndexChart || undefined}
                    >
                      {!showIndexChart && instrumentButton}
                      {!showIndexChart && chartSwitch}
                      <div className="mc-stepper">
                        <button
                          type="button"
                          onClick={() => stepActiveStrike(-1)}
                          disabled={chain.length === 0}
                          aria-label="Step strike down"
                        >
                          −
                        </button>
                        <MobileStrikeButton
                          side={activeOptSide}
                          strike={activeOptLeg?.strike}
                          onFlip={() => handleSelectSide(activeOptSide === 'CE' ? 'PE' : 'CE')}
                          onOpenChain={() => setChainOpen(true)}
                        />
                        <button
                          type="button"
                          onClick={() => stepActiveStrike(1)}
                          disabled={chain.length === 0}
                          aria-label="Step strike up"
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={snapActiveToAtm}
                        disabled={chainResp?.atm_strike == null}
                        className="mc-atm"
                        title="Snap to ATM"
                      >
                        ATM
                      </button>
                      {activeOptLeg && (
                        <button
                          type="button"
                          aria-label="Option SL/TP"
                          onClick={() =>
                            openLegSL(
                              activeOptLeg,
                              activeOptPos?.product as ScalpingProduct | undefined
                            )
                          }
                          className={activeOptEffectiveSL ? 'mc-sl text-[#FFB4AB]' : 'mc-sl'}
                        >
                          <span className="mc-stop">{formatSLBadge(activeOptEffectiveSL)}</span>
                          <span className="mc-stop-short">SL</span>
                        </button>
                      )}
                      {activeOptPos && (
                        <button
                          type="button"
                          onClick={() => setDrawerOpen(true)}
                          aria-label="Position details"
                          className={`mc-position ${activeOptPos.totalPnl >= 0 ? 'text-[#4EDEA3]' : 'text-[#FFB4AB]'}`}
                        >
                          <span>
                            {activeOptPos.netQty > 0 ? '+' : ''}
                            {activeOptPos.netQty}
                          </span>
                          <small>
                            {activeOptPos.totalPnl >= 0 ? '+' : ''}
                            {activeOptPos.totalPnl.toFixed(0)}
                          </small>
                        </button>
                      )}
                      {!showIndexChart && toolsButton}
                    </div>
                  </div>
                )}
                <div className="relative flex-1 min-h-0">
                  {maximizedPane === 'OPTION' && (
                    <div className="mc-full">
                      <div className="mc-controls">{chartSwitch}</div>
                      <ChartDrawToolbar
                        title={`${activeOptLeg?.strike ?? ''} ${activeOptSide}`}
                        ltpText={
                          activeOptTick?.ltp != null ? activeOptTick.ltp.toFixed(optDec) : undefined
                        }
                        activeTool={drawTool}
                        onSelectTool={(t) => {
                          setArmedEntryPick(null)
                          setDrawTool(t)
                        }}
                        onUndo={() => optionDrawApiRef.current?.undo()}
                        onClearDrawings={() => optionDrawApiRef.current?.clearAll()}
                        onExitMaximize={exitFullscreenPane}
                        compact
                      />
                    </div>
                  )}
                  {maximizedPane === 'OPTION' && !isLandscape && (
                    <div className="pointer-events-none absolute bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#2D3137] bg-[#10141A]/85 px-2.5 py-0.5 font-mono text-[10px] text-[#86948A] backdrop-blur-sm">
                      Rotate device sideways if orientation stays portrait
                    </div>
                  )}
                  <ScalpChart
                    symbol={activeOptLeg?.symbol ?? ''}
                    exchange={activeOptLeg?.exchange ?? ''}
                    interval={chartTf}
                    title={`${activeOptLeg?.strike ?? ''} ${activeOptSide}`}
                    showOhlc={false}
                    hideLegend
                    compact
                    priceAxisWidth={46}
                    hideVolume={!showVolume}
                    themeId={chartTheme}
                    linkGroup={maximizedPane === null && splitMode ? chartLinkGroup : null}
                    alignNonce={alignNonce}
                    positionLine={activeOptPosLine}
                    onUpdateLevels={
                      activeOptLeg && activeOptPos ? handleChartLevelUpdate : undefined
                    }
                    onClearLevel={activeOptEffectiveSL ? handleChartLevelClear : undefined}
                    enableDrawings={maximizedPane === 'OPTION'}
                    activeDrawTool={maximizedPane === 'OPTION' ? drawTool : null}
                    onDrawToolChange={setDrawTool}
                    drawApiRef={optionDrawApiRef}
                    onInvalidLevel={(msg) => showToast.error(msg, 'orders')}
                  />
                </div>
              </section>
            )}
          </Suspense>
        </main>

        {/* Compact Bottom Dock (Portrait) / Slim Single-Row Zen Dock / Right Thumb Rail (Landscape) */}
        <footer
          className={`shrink-0 border-t border-[#2D3137] bg-[#181C22] landscape:w-[132px] landscape:border-t-0 landscape:border-l landscape:p-1.5 landscape:flex landscape:flex-col landscape:justify-between ${
            zenMode ? 'px-2 py-1' : 'px-2.5 py-1.5 flex flex-col gap-1.5'
          }`}
        >
          {zenMode && !isLandscape ? (
            <div className="flex items-center gap-1">
              <div className="flex shrink-0 items-center gap-0.5 rounded bg-[#10141A] px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setLots((n) => Math.max(1, n - 1))}
                  aria-label="Decrease lots"
                  className="rounded-sm bg-[#262A31] px-1.5 py-0.5 font-mono text-xs text-[#DFE2EB]"
                >
                  −
                </button>
                <span className="px-1 font-mono text-[11px] font-semibold tabular-nums text-[#DFE2EB]">
                  {lots}L
                </span>
                <button
                  type="button"
                  onClick={() => setLots((n) => Math.min(MAX_LOTS, n + 1))}
                  aria-label="Increase lots"
                  className="rounded-sm bg-[#262A31] px-1.5 py-0.5 font-mono text-xs text-[#DFE2EB]"
                >
                  +
                </button>
              </div>
              <button
                type="button"
                disabled={
                  !peLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${peLeg.exchange}:${peLeg.symbol}:BUY`)
                }
                onClick={() => void submitOrder(peLeg, 'BUY')}
                className="flex-1 truncate rounded bg-[#17479B] px-1.5 py-1.5 text-xs font-bold text-[#E6F2FF] active:scale-95 disabled:opacity-50"
              >
                → {peStrike || '—'} PE
              </button>
              <button
                type="button"
                disabled={
                  !ceLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${ceLeg.exchange}:${ceLeg.symbol}:BUY`)
                }
                onClick={() => void submitOrder(ceLeg, 'BUY')}
                className="flex-1 truncate rounded bg-[#10B981] px-1.5 py-1.5 text-xs font-bold text-[#002113] active:scale-95 disabled:opacity-50"
              >
                ↑ {ceStrike || '—'} CE
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="shrink-0 rounded bg-[#262A31] px-2 py-1.5 font-mono text-[11px] font-semibold text-[#DFE2EB]"
              >
                {openPositionsCount}
              </button>
              <button
                type="button"
                disabled={closingAll}
                onClick={doCloseAll}
                title="Exit All"
                className="shrink-0 rounded bg-[#410002] px-2 py-1.5 text-[11px] font-bold text-[#FFB4AB] hover:bg-[#93000A] disabled:opacity-50"
              >
                {closingAll ? '...' : 'Exit'}
              </button>
            </div>
          ) : (
            <>
              {/* Row 1 (or Top of Landscape Rail): Lots Stepper + Pos + Exit All */}
              <div className="flex items-center justify-between gap-1.5 landscape:flex-col landscape:items-stretch">
                <div className="flex items-center justify-between gap-1 rounded bg-[#10141A] px-1.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => setLots((n) => Math.max(1, n - 1))}
                    aria-label="Decrease lots"
                    className="rounded-sm bg-[#262A31] px-2 py-0.5 font-mono text-xs text-[#DFE2EB] hover:bg-[#353940]"
                  >
                    −
                  </button>
                  <span className="px-1 font-mono text-xs font-semibold tabular-nums text-[#DFE2EB]">
                    {lots}L{!isLandscape && lotSize > 0 ? ` (${lots * lotSize})` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLots((n) => Math.min(MAX_LOTS, n + 1))}
                    aria-label="Increase lots"
                    className="rounded-sm bg-[#262A31] px-2 py-0.5 font-mono text-xs text-[#DFE2EB] hover:bg-[#353940]"
                  >
                    +
                  </button>
                </div>

                <div className="flex items-center gap-1 landscape:grid landscape:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setDrawerOpen((v) => !v)}
                    className="rounded bg-[#262A31] px-2.5 py-1 text-[11px] font-semibold text-[#DFE2EB] hover:bg-[#353940]"
                  >
                    Pos ({openPositionsCount})
                  </button>

                  <button
                    type="button"
                    disabled={closingAll}
                    onClick={doCloseAll}
                    className="rounded bg-[#410002] px-2.5 py-1 text-[11px] font-semibold text-[#FFB4AB] hover:bg-[#93000A] hover:text-[#FFDAD6] disabled:opacity-50"
                  >
                    {closingAll ? 'Exiting...' : 'Exit'}
                  </button>
                </div>
              </div>

              {/* Row 2 (or Bottom of Landscape Rail): Buy Put (left) + Buy Call (right) with Live Cost */}
              <div className="grid grid-cols-2 gap-1.5 landscape:grid-cols-1">
                <div className="flex flex-col items-center gap-0.5">
                  <button
                    type="button"
                    disabled={
                      !peLeg ||
                      riskLocked ||
                      pendingOrderKeys.has(`${peLeg.exchange}:${peLeg.symbol}:BUY`)
                    }
                    onClick={() => void submitOrder(peLeg, 'BUY')}
                    className="w-full rounded bg-[#17479B] py-2 text-xs font-bold text-[#E6F2FF] transition-transform hover:bg-[#2563EB] hover:text-white active:scale-95 disabled:opacity-50 sm:text-sm"
                  >
                    → Buy {peStrike || '—'} PE
                  </button>
                  <CostEstimate
                    symbol={peLeg?.symbol}
                    exchange={peLeg?.exchange}
                    qty={peQty}
                    switchKey={`${activeSide}:${underlying}:${peStrike}:${expiry}`}
                    decimals={0}
                    className="text-[11px]"
                  />
                </div>

                <div className="flex flex-col items-center gap-0.5">
                  <button
                    type="button"
                    disabled={
                      !ceLeg ||
                      riskLocked ||
                      pendingOrderKeys.has(`${ceLeg.exchange}:${ceLeg.symbol}:BUY`)
                    }
                    onClick={() => void submitOrder(ceLeg, 'BUY')}
                    className="w-full rounded bg-[#10B981] py-2 text-xs font-bold text-[#002113] transition-transform hover:bg-[#4EDEA3] active:scale-95 disabled:opacity-50 sm:text-sm"
                  >
                    ↑ Buy {ceStrike || '—'} CE
                  </button>
                  <CostEstimate
                    symbol={ceLeg?.symbol}
                    exchange={ceLeg?.exchange}
                    qty={ceQty}
                    switchKey={`${activeSide}:${underlying}:${ceStrike}:${expiry}`}
                    decimals={0}
                    className="text-[11px]"
                  />
                </div>
              </div>
            </>
          )}
        </footer>
      </div>

      <SettingsSheet
        open={toolsOpen}
        onOpenChange={setToolsOpen}
        title="Chart tools"
        summary={
          <>
            <span>
              {underlying} · {expiry} · {product}
            </span>
            <small>· {feed}</small>
          </>
        }
        sandbox={sandbox}
        sections={[
          {
            label: 'Charts',
            icon: CandlestickChart,
            content: (
              <>
                <LayoutPicker
                  split={splitMode}
                  theme={chartTheme}
                  onToggle={withToolsClosed(handleCycleLayout)}
                />
                <div className="ms-row">
                  <Clock3 aria-hidden="true" />
                  <span className="flex-1">Timeframe</span>
                  {timeframeControl}
                </div>
                <div className="ms-row">
                  <Maximize2 aria-hidden="true" />
                  <span className="flex-1">Full screen</span>
                  <div className="ms-expand">
                    {showIndexChart && (
                      <button
                        type="button"
                        aria-label="Fullscreen Spot"
                        onClick={withToolsClosed(() => enterFullscreenPane('INDEX'))}
                      >
                        Spot <ArrowUpRight aria-hidden="true" />
                      </button>
                    )}
                    {showOptionChart && (
                      <button
                        type="button"
                        aria-label={`Fullscreen ${activeOptSide}`}
                        onClick={withToolsClosed(() => enterFullscreenPane('OPTION'))}
                      >
                        {activeOptSide} <ArrowUpRight aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                {splitMode && (
                  <ActionRow
                    icon={AlignHorizontalJustifyCenter}
                    label="Align charts"
                    onClick={withToolsClosed(() => setAlignNonce((n) => n + 1))}
                  />
                )}
                <ActionRow
                  icon={ListTree}
                  label="Option chain"
                  value={activeOptLeg && `${activeOptLeg.strike} ${activeOptSide}`}
                  onClick={withToolsClosed(() => setChainOpen(true))}
                />
                <ActionRow
                  icon={SlidersHorizontal}
                  label="Instrument settings"
                  onClick={withToolsClosed(() => openConfig())}
                />
              </>
            ),
          },
          {
            label: 'Display',
            icon: Palette,
            content: (
              <>
                <SettingSwitch
                  icon={ChartNoAxesColumn}
                  label="Volume"
                  checked={showVolume}
                  onChange={setShowVolume}
                />
                <SettingSwitch
                  icon={ScanLine}
                  label="Index levels"
                  checked={showIndexLevels}
                  onChange={setShowIndexLevels}
                />
                <SettingSwitch
                  icon={Layers}
                  label="Open interest"
                  checked={showOiProfile}
                  onChange={setShowOiProfile}
                />
                <SettingSwitch
                  icon={PanelsTopLeft}
                  label="Zen dock"
                  checked={zenMode}
                  onChange={setZenMode}
                />
                <ThemeGallery value={chartTheme} onChange={setChartTheme} />
              </>
            ),
          },
          {
            label: 'Trading',
            icon: ShieldCheck,
            content: (
              <>
                <OneClickSetting armed={armed} onChange={setArmed} />
                <h3 className="ms-subtitle">Spot triggers</h3>
                <ActionRow
                  icon={TrendingUp}
                  label="Spot entry"
                  hint={riskLocked ? 'Trading locked' : 'Set a level for automatic entry'}
                  disabled={!underlyingSym || !expiry || riskLocked}
                  value={activeSpotEntries.length || undefined}
                  onClick={withToolsClosed(() => setSpotEntryOpen(true))}
                />
                <ActionRow
                  icon={Shield}
                  label="Spot SL/TP"
                  hint={
                    openPositionsCount
                      ? 'Set a stop or target on an open position'
                      : 'Requires an open position'
                  }
                  disabled={!underlyingSym || openPositionsCount === 0}
                  value={activeSpotTriggerItems.length || undefined}
                  onClick={withToolsClosed(() => setIndexTriggerOpen(true))}
                />
                <h3 className="ms-subtitle">Orders &amp; risk</h3>
                <ActionRow
                  icon={SlidersHorizontal}
                  label="Order defaults"
                  hint="Stop-loss, target and trailing step"
                  onClick={withToolsClosed(() => openConfig('Orders'))}
                />
                <ActionRow
                  icon={ShieldCheck}
                  label="Risk rules"
                  onClick={withToolsClosed(() => setGuideOpen(true))}
                />
              </>
            ),
          },
        ]}
      />

      <PositionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        positionRows={displayMtm.displayPositionRows}
        orders={scopedOrders}
        trades={displayMtm.scopedTrades}
        netMtm={displayMtm.netMtm}
        closingKeys={closingKeys}
        closingAll={closingAll}
        brokerName={brokerName}
        onBrokerageRateChange={setBrokerageRate}
        appMode={appMode}
        funds={fundsQuery.data ?? null}
        fundsLoading={fundsQuery.isFetching}
        onRefreshFunds={() => void fundsQuery.refetch()}
        capitalBuyLegs={capitalBuyLegs}
        onCloseRow={doCloseRow}
        onCloseHalf={doCloseHalf}
        onBreakevenSL={doBreakevenSL}
        lotSizeForRow={lotSizeForRow}
        onEditSL={(r) =>
          setSlDialogTarget({
            symbol: r.symbol,
            exchange: r.exchange,
            product: r.product,
            optionType: r.symbol.toUpperCase().endsWith('PE') ? 'PE' : 'CE',
          })
        }
        onCancelAll={doCancelAll}
        onCloseAll={doCloseAll}
      />

      <ScalpingGuideDialog
        open={guideOpen}
        onOpenChange={setGuideOpen}
        riskGuard={riskGuard}
        compact
      />

      <MobileConfigDialog
        initialSection={configSection}
        open={configOpen}
        onOpenChange={setConfigOpen}
        exchange={exchange}
        onExchangeChange={handleExchangeChange}
        underlying={underlying}
        allUnderlyings={allUnderlyings}
        onSelectUnderlying={handleSelectUnderlying}
        expiry={expiry}
        expiries={expiries}
        onExpiryChange={setExpiry}
        product={product}
        onProductChange={setProduct}
        armed={armed}
        onArmedChange={setArmed}
        timeframeControl={timeframeControl}
        appMode={appMode}
        predefSlOn={predefSlOn}
        onPredefSlOnChange={setPredefSlOn}
        predefSlValue={predefSlValue}
        onPredefSlValueChange={setPredefSlValue}
        predefSlUnit={predefSlUnit}
        onPredefSlUnitChange={setPredefSlUnit}
        predefTgtOn={predefTgtOn}
        onPredefTgtOnChange={setPredefTgtOn}
        predefTgtValue={predefTgtValue}
        onPredefTgtValueChange={setPredefTgtValue}
        predefTgtUnit={predefTgtUnit}
        onPredefTgtUnitChange={setPredefTgtUnit}
        predefTrailStep={predefTrailStep}
        onPredefTrailStepChange={setPredefTrailStep}
        soundEnabled={soundEnabled}
        onSoundEnabledChange={handleSoundEnabledChange}
        chartTheme={chartTheme}
        onChartThemeChange={setChartTheme}
      />

      <SetSLDialog
        open={slDialogOpen}
        onOpenChange={(o) => {
          if (!o) setSlDialogTarget(null)
        }}
        leg={slDialogLeg}
        product={slDialogTarget?.product ?? product}
        side={slDialogSide}
        entryPrice={slDialogEntry}
        quantity={slDialogQty}
        ltp={slDialogTick?.ltp}
        existing={slDialogExisting}
        onSave={(sl: SLState) => setSL(sl)}
        onClear={
          slDialogExisting && slDialogTarget
            ? () =>
                clearSL(slDialogTarget.symbol, slDialogTarget.exchange, slDialogExisting.product)
            : undefined
        }
      />

      <IndexTriggerDialog
        open={indexTriggerOpen}
        onOpenChange={setIndexTriggerOpen}
        symbol={underlyingSym}
        exchange={underlyingExch}
        ltp={underlyingTick?.ltp}
        openPositions={openPositionRows}
        triggerMap={triggerMap}
        onSave={setIndexTrigger}
        onClearLeg={clearIndexTrigger}
      />

      <SpotEntryDialog
        open={spotEntryOpen}
        onOpenChange={setSpotEntryOpen}
        symbol={underlyingSym}
        exchange={underlyingExch}
        foExchange={foExchange}
        expiry={expiry}
        product={product}
        lots={lots}
        ltp={underlyingTick?.ltp}
        entries={activeSpotEntries}
        onSave={saveIndexEntry}
        onDelete={deleteIndexEntry}
        onStartChartPick={(opts) => {
          setDrawTool(null)
          setMaximizedPane(null)
          setLayoutMode('split')
          if (activeSide === 'INDEX') setActiveSide('CE')
          setArmedEntryPick(opts)
          showToast.info(`Tap Index chart to drop BUY ATM ${opts.optionType}`, 'orders')
        }}
      />
    </div>
  )
}
