import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  HelpCircle,
  ListChecks,
  Maximize2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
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
import { Link } from 'react-router'
import { scalpingApi } from '@/api/scalping'
import { type QuotesData, tradingApi } from '@/api/trading'
import { ChartDrawToolbar } from '@/components/scalping/ChartDrawToolbar'
import { ChartThemePicker } from '@/components/scalping/ChartThemePicker'
import { ExecutionBar, QuoteDetails } from '@/components/scalping/ExecutionBar'
import { CostEstimate } from '@/components/scalping/CostEstimate'
import { GamepadConfigDialog } from '@/components/scalping/GamepadConfigDialog'
import { IndexTriggerDialog } from '@/components/scalping/IndexTriggerDialog'
import {
  type CapitalBuyLeg,
  type DrawerTab,
  PositionDrawer,
} from '@/components/scalping/PositionDrawer'
import { RiskLockBanner } from '@/components/scalping/RiskGuardPanel'
import type { ScalpSpotEntryItem, ScalpSpotTriggerItem } from '@/components/scalping/ScalpChart'
import { ScalpingGuideDialog } from '@/components/scalping/ScalpingGuideDialog'
import { SetSLDialog } from '@/components/scalping/SetSLDialog'
import { newEntryId, SpotEntryDialog } from '@/components/scalping/SpotEntryDialog'
import { Button } from '@/components/ui/button'
import {
  loadScalpFeedbackEnabled,
  saveScalpFeedbackEnabled,
  triggerScalpCue,
} from '@/lib/scalpingFeedback'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useGamepadScalper } from '@/hooks/useGamepadScalper'
import { type IndexEntryState, useIndexEntry } from '@/hooks/useIndexEntry'
import { indexTriggerKey, legTriggerId, useIndexTrigger } from '@/hooks/useIndexTrigger'
import { useMarketData } from '@/hooks/useMarketData'
import { useOIProfile } from '@/hooks/useOIProfile'
import { useOrderEventRefresh } from '@/hooks/useOrderEventRefresh'
import { useScalpingRiskGuard } from '@/hooks/useScalpingRiskGuard'
import { findLegSL, type SLState, useTrailingSL } from '@/hooks/useTrailingSL'
import type { ScalpDrawTool } from '@/lib/scalpingDrawings'
import {
  cycleInstrumentSlot,
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadActionId,
  type GamepadBindings,
  getGamepadActionMeta,
  isActionAllowedWhenMuted,
  loadGamepadBindings,
  saveGamepadBindings,
} from '@/lib/scalpingGamepad'
import { priceDecimals } from '@/lib/scalpingPrice'
import { buildPositionRows } from '@/lib/scalpingRows'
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
  SearchInstrument,
  Segment,
  SelectedLeg,
} from '@/types/scalping'
import { showToast } from '@/utils/toast'

const ScalpChart = lazy(() =>
  import('@/components/scalping/ScalpChart').then((m) => ({ default: m.ScalpChart }))
)

const DEFAULT_STRIKE_COUNT = 10
const MAX_LOTS = 20
const ORDER_COOLDOWN_MS = 120
const CHART_TF_STORAGE_KEY = 'scalping.chartTf'
const INDEX_LEVELS_STORAGE_KEY = 'oa-scalp-index-levels'
const OI_PROFILE_STORAGE_KEY = 'oa-scalp-oi-profile'
const CHART_TIMEFRAMES = ['1m', '5m', '15m'] as const

type ScalpingExchange = 'NSE' | 'BSE' | 'NFO' | 'BFO' | 'MCX' | 'CDS'
const EXCHANGES: ScalpingExchange[] = ['NSE', 'BSE', 'NFO', 'BFO', 'MCX', 'CDS']

const DEFAULT_UNDERLYING: Record<string, string> = {
  NFO: 'NIFTY',
  BFO: 'SENSEX',
  MCX: 'CRUDEOIL',
  CDS: 'USDINR',
}

const isEquityExchange = (e: ScalpingExchange) => e === 'NSE' || e === 'BSE'

const isTodayTs = (ts?: string): boolean => {
  if (!ts) return true
  const todayKey = new Date().toLocaleDateString('en-CA')
  if (/^\d{4}-\d{2}-\d{2}/.test(ts)) return ts.slice(0, 10) === todayKey
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return true
  return d.toLocaleDateString('en-CA') === todayKey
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

function loadChartTf(): string {
  try {
    const v = localStorage.getItem(CHART_TF_STORAGE_KEY)
    if (v && (CHART_TIMEFRAMES as readonly string[]).includes(v)) return v
  } catch {
    // ignore storage failures
  }
  return '1m'
}

function loadIndexLevels(): boolean {
  try {
    return localStorage.getItem(INDEX_LEVELS_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

function loadOiProfile(): boolean {
  try {
    return localStorage.getItem(OI_PROFILE_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function apiErrorMessage(e: unknown): string {
  const err = e as { response?: { data?: { message?: string } }; message?: string }
  return err.response?.data?.message || err.message || 'Order failed'
}

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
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
    optionType: type.toUpperCase() as 'CE' | 'PE',
    strike: row.strike,
    lotsize: leg.lotsize ?? 0,
    tickSize: leg.tick_size ?? 0,
  }
}

export default function Scalping() {
  const apiKey = useAuthStore((s) => s.apiKey)
  const brokerName = useAuthStore((s) => s.user?.broker)
  const appMode = useThemeStore((s) => s.appMode)
  const queryClient = useQueryClient()

  const [exchange, setExchange] = useState<ScalpingExchange>('NFO')
  const [segment, setSegment] = useState<Segment>('OPTIONS')
  const isEquityExch = isEquityExchange(exchange)
  const optionsMode = !isEquityExch && segment === 'OPTIONS'
  const isSingle = !optionsMode

  const [underlying, setUnderlying] = useState<string>(DEFAULT_UNDERLYING.NFO)
  const pendingUnderlyingRef = useRef<string | null>(null)
  const [underlyingQuery, setUnderlyingQuery] = useState('')
  const [underlyingOpen, setUnderlyingOpen] = useState(false)
  const [expiry, setExpiry] = useState<string>('')
  const [ceStrike, setCeStrike] = useState<string>('')
  const [peStrike, setPeStrike] = useState<string>('')

  const [searchQuery, setSearchQuery] = useState('')
  const [instrument, setInstrument] = useState<SearchInstrument | null>(null)
  const [equityShares, setEquityShares] = useState(1)

  const [armed, setArmed] = useState(false)
  const [slip, setSlip] = useState('')
  const [lots, setLots] = useState(1)
  const [product, setProduct] = useState<ScalpingProduct>('NRML')
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null)
  const [chartTf, setChartTf] = useState<string>(loadChartTf)
  const [alignNonce, setAlignNonce] = useState(0)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('positions')
  const [guideOpen, setGuideOpen] = useState(false)
  const [closingKeys, setClosingKeys] = useState<Set<string>>(() => new Set())
  const closingKeysRef = useRef<Set<string>>(new Set())
  const [closingAll, setClosingAll] = useState(false)
  const closingAllRef = useRef(false)
  const [pendingOrderKeys, setPendingOrderKeys] = useState<Set<string>>(() => new Set())
  const orderPendingRef = useRef<Set<string>>(new Set())
  const [soundEnabled, setSoundEnabled] = useState<boolean>(loadScalpFeedbackEnabled)
  const chartLinkGroup = useMemo(() => createLinkGroup({ crosshair: true, viewport: true }), [])

  useEffect(() => () => chartLinkGroup.destroy(), [chartLinkGroup])

  // Controller state & custom bindings
  const [controllerDialogOpen, setControllerDialogOpen] = useState(false)
  const [controllerArmed, setControllerArmed] = useState(false)
  const [bindings, setBindings] = useState<GamepadBindings>(loadGamepadBindings)
  const [capturingAction, setCapturingAction] = useState<GamepadActionId | null>(null)

  // Predefined SL / Target (auto-attached to entries when toggled on)
  const [focused, setFocused] = useState(false)
  const [centerWidth, setCenterWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('scalping.centerWidth'))
      return saved >= 26 && saved <= 60 ? saved : 34
    } catch {
      return 34
    }
  })
  const [chartTheme, setChartTheme] = useState<ScalpThemeId>(loadScalpThemeId)
  const [showIndexLevels, setShowIndexLevels] = useState<boolean>(loadIndexLevels)
  const [showOiProfile, setShowOiProfile] = useState<boolean>(loadOiProfile)
  const [predefSlOn, setPredefSlOn] = useState(false)
  const [predefSlValue, setPredefSlValue] = useState('')
  const [predefSlUnit, setPredefSlUnit] = useState<'PTS' | 'PCT'>('PTS')
  const [predefTgtOn, setPredefTgtOn] = useState(false)
  const [predefTgtValue, setPredefTgtValue] = useState('')
  const [predefTgtUnit, setPredefTgtUnit] = useState<'PTS' | 'PCT'>('PTS')
  const [predefTrailStep, setPredefTrailStep] = useState('')

  useEffect(() => {
    setArmed(false)
    setArmedEntryPick(null)
    setSlip('')
    setLastLatencyMs(null)
    setControllerArmed(false)
  }, [appMode])

  useEffect(() => {
    try {
      localStorage.setItem(CHART_TF_STORAGE_KEY, chartTf)
    } catch {
      // ignore storage failures
    }
  }, [chartTf])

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
    saveGamepadBindings(bindings)
  }, [bindings])

  useEffect(() => {
    saveScalpThemeId(chartTheme)
  }, [chartTheme])

  useEffect(() => {
    if (isEquityExch) {
      setSegment('EQUITY')
    } else {
      setSegment((s) => (s === 'OPTIONS' || s === 'FUTURES' ? s : 'OPTIONS'))
      const override = pendingUnderlyingRef.current
      pendingUnderlyingRef.current = null
      setUnderlying(override || DEFAULT_UNDERLYING[exchange] || '')
    }
    setInstrument(null)
    setSearchQuery('')
    setUnderlyingQuery('')
    setExpiry('')
    setCeStrike('')
    setPeStrike('')
  }, [exchange, isEquityExch])

  useEffect(() => {
    setProduct(isEquityExch ? 'MIS' : 'NRML')
  }, [isEquityExch])

  const { data: eqSearchResp } = useQuery({
    queryKey: ['scalping', 'eqsearch', exchange, searchQuery],
    queryFn: () => scalpingApi.search(exchange, searchQuery),
    enabled: isEquityExch && searchQuery.trim().length >= 2,
  })
  const equityResults = eqSearchResp?.data ?? []

  const undInstrumentType = segment === 'FUTURES' ? 'futures' : 'options'
  const { data: allUndResp } = useQuery({
    queryKey: ['scalping', 'allunderlyings', exchange, undInstrumentType],
    queryFn: () => scalpingApi.getAllUnderlyings(exchange, undInstrumentType),
    enabled: !isEquityExch,
    staleTime: 5 * 60 * 1000,
  })
  const allUnderlyings = useMemo(() => allUndResp?.data ?? [], [allUndResp])
  const underlyingMatches = useMemo(() => {
    const q = underlyingQuery.trim().toUpperCase()
    const list = q ? allUnderlyings.filter((u) => u.toUpperCase().includes(q)) : allUnderlyings
    return list.slice(0, 200)
  }, [allUnderlyings, underlyingQuery])

  const { data: expiryResp } = useQuery({
    queryKey: ['scalping', 'expiry', exchange, underlying],
    queryFn: () => scalpingApi.getExpiry(underlying, exchange, 'options'),
    enabled: optionsMode && !!underlying,
  })
  const expiries = useMemo(() => expiryResp?.data ?? [], [expiryResp])
  if (optionsMode && underlying && !expiry && expiries[0]) {
    setExpiry(expiries[0])
  }

  const { data: chainResp } = useQuery({
    queryKey: ['scalping', 'strikes', exchange, underlying, expiry],
    queryFn: () => scalpingApi.getStrikes(underlying, exchange, expiry, DEFAULT_STRIKE_COUNT),
    enabled: optionsMode && !!underlying && !!expiry,
  })
  const chain = useMemo(
    () => (optionsMode ? (chainResp?.chain ?? []) : []),
    [optionsMode, chainResp]
  )
  const foExchange = chainResp?.fo_exchange ?? exchange
  const underlyingSym = optionsMode ? (chainResp?.underlying_symbol ?? '') : ''
  const underlyingExch = optionsMode ? (chainResp?.underlying_exchange ?? '') : ''

  const { data: futResp } = useQuery({
    queryKey: ['scalping', 'futures', exchange, underlying],
    queryFn: () => scalpingApi.futures(underlying, exchange),
    enabled: !isEquityExch && segment === 'FUTURES' && !!underlying,
  })
  const futContracts = useMemo(() => futResp?.data ?? [], [futResp])

  if (!isEquityExch && segment === 'FUTURES' && futContracts.length > 0) {
    const stillValid = instrument && futContracts.some((c) => c.symbol === instrument.symbol)
    if (!stillValid) {
      const c = futContracts[0]
      setInstrument({ symbol: c.symbol, exchange, lotsize: c.lotsize, name: underlying })
    }
  }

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

  const singleLeg: SelectedLeg | null = useMemo(
    () =>
      !optionsMode && instrument
        ? {
            symbol: instrument.symbol,
            exchange: instrument.exchange,
            optionType: 'CE',
            strike: 0,
            lotsize: instrument.lotsize || 1,
            tickSize: 0,
          }
        : null,
    [optionsMode, instrument]
  )

  const { data: posResp } = useQuery({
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
  const { data: trdResp } = useQuery({
    queryKey: ['scalping', 'trades', appMode],
    queryFn: () => tradingApi.getTrades(apiKey ?? ''),
    enabled: !!apiKey,
    refetchOnWindowFocus: true,
  })
  const { data: trackedResp } = useQuery({
    queryKey: ['scalping', 'tracked', appMode],
    queryFn: () => scalpingApi.getTracked(),
  })

  const positions = useMemo(() => posResp?.data ?? [], [posResp])
  const orders = useMemo(() => ordResp?.data?.orders ?? [], [ordResp])
  const trades = useMemo(() => trdResp?.data ?? [], [trdResp])
  const trackedKeys = useMemo(
    () => new Set((trackedResp?.data ?? []).map((t) => `${t.exchange}:${t.symbol}:${t.product}`)),
    [trackedResp]
  )

  const scopedOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          isTodayTs(o.timestamp) &&
          trackedKeys.has(`${o.exchange}:${o.symbol}:${(o.product || '').toUpperCase()}`)
      ),
    [orders, trackedKeys]
  )
  const scopedTrades = useMemo(
    () =>
      trades.filter(
        (t) =>
          isTodayTs(t.timestamp) &&
          trackedKeys.has(`${t.exchange}:${t.symbol}:${(t.product || '').toUpperCase()}`)
      ),
    [trades, trackedKeys]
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
    if (optionsMode && underlyingSym && underlyingExch) add(underlyingSym, underlyingExch)
    if (ceLeg) add(ceLeg.symbol, ceLeg.exchange)
    if (peLeg) add(peLeg.symbol, peLeg.exchange)
    if (singleLeg) add(singleLeg.symbol, singleLeg.exchange)
    for (const p of positions) {
      if (Number(p.quantity) !== 0) add(p.symbol, p.exchange)
    }
    return list
  }, [optionsMode, underlyingSym, underlyingExch, ceLeg, peLeg, singleLeg, positions])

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on symbolsKey and WS auth state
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
    if (isAuthenticated)
      return () => {
        cancelled = true
      }
    const id = window.setInterval(fetchMq, 30_000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [apiKey, symbolsKey, isAuthenticated])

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
  const singleTick = singleLeg ? getTick(singleLeg.symbol, singleLeg.exchange) : undefined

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
    enabled: Boolean(showOiProfile && optionsMode),
  })

  const stops = useTrailingSL(appMode)
  const { slMap, setSL, clearSL } = stops
  const {
    riskGuard,
    isLocked: riskLocked,
    unavailable: riskUnavailable,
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
    if (optionsMode) {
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
    } else if (singleLeg) {
      out.push({
        label: singleLeg.symbol,
        side: 'SINGLE',
        symbol: singleLeg.symbol,
        exchange: singleLeg.exchange,
        ltp: singleTick?.ltp ?? null,
        lotsize: segment === 'EQUITY' ? 1 : singleLeg.lotsize,
        selectedUnits: segment === 'EQUITY' ? equityShares : lots,
        isEquity: segment === 'EQUITY',
        isFutures: segment === 'FUTURES',
      })
    }
    return out
  }, [
    optionsMode,
    ceLeg,
    peLeg,
    singleLeg,
    ceTick?.ltp,
    peTick?.ltp,
    singleTick?.ltp,
    lots,
    equityShares,
    segment,
  ])
  const triggers = useIndexTrigger(appMode)
  const { triggerMap, setIndexTrigger, clearIndexTrigger } = triggers
  const [indexTriggerOpen, setIndexTriggerOpen] = useState(false)
  const entries = useIndexEntry(appMode)
  const { entryMap, saveIndexEntry, deleteIndexEntry } = entries
  const reloadRules = useCallback(() => {
    void stops.reload()
    void triggers.reload()
    void entries.reload()
  }, [stops.reload, triggers.reload, entries.reload])
  const [spotEntryOpen, setSpotEntryOpen] = useState(false)
  const [maximizedPane, setMaximizedPane] = useState<'CE' | 'INDEX' | 'PE' | 'SINGLE' | null>(null)
  const [drawTool, setDrawTool] = useState<ScalpDrawTool>(null)
  const [armedEntryPick, setArmedEntryPick] = useState<{
    optionType: OptionType
    slPts: number
    tpPts: number
  } | null>(null)
  const singleDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const ceDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const indexDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const peDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)

  const positionRows = useMemo(
    () => buildPositionRows(positions, trades, slMap, liveLtp, trackedKeys),
    [positions, trades, slMap, liveLtp, trackedKeys]
  )
  const openPositionRows = useMemo(() => positionRows.filter((r) => r.netQty !== 0), [positionRows])
  const openPositionsCount = openPositionRows.length
  const netQty = positionRows.reduce((a, r) => a + r.netQty, 0)
  const mtm = positionRows.reduce((a, r) => a + r.totalPnl, 0)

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

  const ceSL = ceLeg ? findLegSL(slMap, ceLeg.symbol, ceLeg.exchange, product) : undefined
  const peSL = peLeg ? findLegSL(slMap, peLeg.symbol, peLeg.exchange, product) : undefined
  const singleSL = singleLeg
    ? findLegSL(slMap, singleLeg.symbol, singleLeg.exchange, product)
    : undefined

  const findOpenRow = (leg: SelectedLeg | null) =>
    leg
      ? (positionRows.find(
          (r) =>
            r.netQty !== 0 &&
            r.symbol === leg.symbol &&
            r.exchange === leg.exchange &&
            r.product === product
        ) ??
        positionRows.find(
          (r) => r.netQty !== 0 && r.symbol === leg.symbol && r.exchange === leg.exchange
        ))
      : undefined
  const cePos = findOpenRow(ceLeg)
  const pePos = findOpenRow(peLeg)
  const singlePos = findOpenRow(singleLeg)

  const ceEffectiveSL = cePos
    ? findLegSL(slMap, cePos.symbol, cePos.exchange, cePos.product)
    : undefined
  const peEffectiveSL = pePos
    ? findLegSL(slMap, pePos.symbol, pePos.exchange, pePos.product)
    : undefined
  const singleEffectiveSL = singlePos
    ? findLegSL(slMap, singlePos.symbol, singlePos.exchange, singlePos.product)
    : undefined

  const handleChartLevelUpdate = useCallback(
    async (
      leg: SelectedLeg | null,
      pos: ScalpingPositionRow | undefined,
      existing: SLState | undefined,
      patch: { sl?: number; target?: number }
    ) => {
      if (!leg || !pos || pos.netQty === 0) return
      const ltp = liveLtpRef.current(leg.symbol, leg.exchange)
      const next = buildUpdatedSLFromDrag({ leg, pos, existing, patch, ltp })
      if (!(await setSL(next))) return
      const dec = priceDecimals(leg.exchange)
      if (patch.sl !== undefined) {
        showToast.success(`SL set to ${patch.sl.toFixed(dec)}`, 'orders')
      } else if (patch.target !== undefined) {
        showToast.success(`Target set to ${patch.target.toFixed(dec)}`, 'orders')
      }
    },
    [setSL]
  )

  const handleChartLevelClear = useCallback(
    async (existing: SLState | undefined, which: 'sl' | 'target') => {
      if (!existing) return
      const result = clearLevelFromSL(existing, which)
      if (result.action === 'delete') {
        if (!(await clearSL(existing.symbol, existing.exchange, existing.product))) return
      } else {
        if (!(await setSL(result.next))) return
      }
      showToast.info(which === 'sl' ? 'Stop-loss cleared' : 'Target cleared', 'orders')
    },
    [clearSL, setSL]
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
    async (key: string, patch: { high?: number; low?: number }) => {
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
      if (
        !(await setIndexTrigger({
          symbol: underlyingSym,
          exchange: underlyingExch,
          legSymbol,
          legExchange,
          legProduct,
          legSide: pos ? (pos.netQty < 0 ? 'SELL' : 'BUY') : (existing?.legSide ?? 'BUY'),
          highTarget: nextHigh,
          lowStop: nextLow,
          entrySpotPrice: existing?.entrySpotPrice,
        }))
      )
        return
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
    async (key: string, which: 'high' | 'low') => {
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
        if (
          !(await clearIndexTrigger(
            trig.symbol,
            trig.exchange,
            trig.legSymbol,
            trig.legExchange,
            trig.legProduct
          ))
        )
          return
      } else {
        if (
          !(await setIndexTrigger({
            ...trig,
            highTarget: nextHigh,
            lowStop: nextLow,
          }))
        )
          return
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
    async (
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
      if (!(await saveIndexEntry(next))) return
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
    async (entryId: string, which: 'entry' | 'sl' | 'tp') => {
      const existing = entryMap[entryId]
      if (!existing) return
      if (which === 'entry') {
        if (!(await deleteIndexEntry(entryId))) return
        showToast.info(`Buy ATM ${existing.optionType} auto-entry cancelled`, 'orders')
        return
      }
      if (
        !(await saveIndexEntry({
          ...existing,
          slPrice: which === 'sl' ? null : existing.slPrice,
          tpPrice: which === 'tp' ? null : existing.tpPrice,
        }))
      )
        return
      showToast.info(which === 'sl' ? 'Pre-SL cleared' : 'Pre-TP cleared', 'orders')
    },
    [entryMap, deleteIndexEntry, saveIndexEntry]
  )

  const handlePickEntryPrice = useCallback(
    async (price: number) => {
      if (riskLocked) {
        showToast.error(`Entry blocked: ${riskLockReason || 'Daily risk limit reached'}`, 'orders')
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
      if (
        !(await saveIndexEntry({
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
        }))
      )
        return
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

  const lastEntrySideRef = useRef<OptionType>('CE')
  const lastFireRef = useRef(0)

  const attachPredefinedSL = useCallback(
    async (
      leg: SelectedLeg,
      action: ScalpingAction,
      prod: ScalpingProduct,
      net: number,
      ltp: number,
      cfg: typeof predefConfig
    ) => {
      if (!net || net > 0 !== (action === 'BUY') || (!cfg.slOn && !cfg.tgtOn)) return
      const next = buildPredefinedSLState({
        leg,
        action,
        quantity: Math.abs(net),
        product: prod,
        ltp,
        cfg,
      })
      if (!next || !(await setSL(next)))
        showToast.error('Fill confirmed. Check protection immediately.', 'orders')
    },
    [setSL]
  )

  const entryState = {
    armed,
    lots,
    product,
    ceLeg,
    peLeg,
    singleLeg,
    appMode,
    segment,
    equityShares,
  }
  const stateRef = useRef(entryState)
  useInsertionEffect(() => {
    stateRef.current = entryState
  })

  const submitOrder = useCallback(
    async (leg: SelectedLeg | null, action: ScalpingAction): Promise<boolean> => {
      if (riskLocked) {
        triggerScalpCue('error')
        showToast.error(`Entry blocked: ${riskLockReason || 'Daily risk limit reached'}`, 'orders')
        return false
      }
      const s = stateRef.current
      if (!s.armed) {
        triggerScalpCue('error')
        showToast.error('One-Click is disarmed — enable it to trade', 'orders')
        return false
      }
      if (!leg) {
        showToast.error('No instrument selected', 'orders')
        return false
      }
      if (!leg.lotsize) {
        showToast.error('Lot/contract size unavailable for this instrument', 'orders')
        return false
      }
      const orderPendingKey = `${leg.exchange}:${leg.symbol}:${action}`
      if (orderPendingRef.current.has(orderPendingKey)) return false
      const now = Date.now()
      if (now - lastFireRef.current < ORDER_COOLDOWN_MS) return false
      lastFireRef.current = now

      const isEquity = s.segment === 'EQUITY'
      const quantity = isEquity ? s.equityShares : s.lots * leg.lotsize
      const sentLots = isEquity ? undefined : s.lots
      if (quantity <= 0) {
        showToast.error('Quantity must be positive', 'orders')
        return false
      }

      orderPendingRef.current.add(orderPendingKey)
      setPendingOrderKeys(new Set(orderPendingRef.current))
      const t0 = performance.now()
      const legLtp =
        liveLtpRef.current(leg.symbol, leg.exchange) ??
        marketDataRef.current.get(`${leg.exchange}:${leg.symbol}`)?.data?.ltp
      const preset = predefRef.current
      try {
        const res = await scalpingApi.placeOrder({
          symbol: leg.symbol,
          exchange: leg.exchange,
          action,
          quantity,
          product: s.product,
          lots: sentLots,
          ltp: legLtp != null && legLtp > 0 ? legLtp : undefined,
        })
        setLastLatencyMs(Math.round(performance.now() - t0))
        if (res.status === 'success') {
          triggerScalpCue('entry')
          if (leg.optionType) lastEntrySideRef.current = leg.optionType
          const fill = Number(res.fill_price)
          setSlip(
            fill > 0 && legLtp
              ? ((fill - legLtp) * (action === 'BUY' ? 1 : -1)).toFixed(
                  priceDecimals(leg.exchange)
                ) + ' pts'
              : ''
          )
          if (!res.reduction && res.confirmed && useThemeStore.getState().appMode === appMode)
            await attachPredefinedSL(
              leg,
              action,
              s.product,
              res.remaining_quantity ?? 0,
              fill || Number(res.average_price),
              preset
            )
          refreshBooks()
          void refreshRiskGuard()
          return true
        }
        triggerScalpCue('error')
        if (s.appMode === 'live') {
          showToast.error(res.message ?? 'Order rejected', 'orders')
        }
        return false
      } catch (e) {
        triggerScalpCue('error')
        const err = e as { response?: { status?: number } }
        if (!err.response || [403, 409, 502, 503].includes(err.response.status ?? 0)) {
          refreshBooks()
          void refreshRiskGuard()
        }
        showToast.error(apiErrorMessage(e), 'orders')
        return false
      } finally {
        orderPendingRef.current.delete(orderPendingKey)
        setPendingOrderKeys(new Set(orderPendingRef.current))
      }
    },
    [attachPredefinedSL, refreshRiskGuard, riskLocked, riskLockReason, appMode, refreshBooks]
  )

  const doCloseAll = useCallback(async () => {
    if (closingAllRef.current) return
    closingAllRef.current = true
    setClosingAll(true)
    try {
      const res = await scalpingApi.closeAll()
      if (res.status === 'success') {
        triggerScalpCue('exit')
        reloadRules()
        showToast.info(res.message ?? 'Exits checked', 'orders')
      } else {
        triggerScalpCue('error')
        if (appMode === 'live') {
          showToast.error(res.message ?? 'Close all failed', 'orders')
        }
      }
    } catch (e) {
      triggerScalpCue('error')
      showToast.error(apiErrorMessage(e), 'orders')
    } finally {
      closingAllRef.current = false
      setClosingAll(false)
    }
    refreshBooks()
  }, [refreshBooks, appMode, reloadRules])

  const doCancelAll = useCallback(async () => {
    if (!window.confirm('Cancel ALL open broker orders, including other strategies?')) return
    try {
      const res = await scalpingApi.cancelAll()
      if (res.status !== 'success' && appMode === 'live') {
        showToast.error(res.message ?? 'Cancel all failed', 'orders')
      }
    } catch (e) {
      showToast.error(apiErrorMessage(e), 'orders')
    }
    refreshBooks()
  }, [refreshBooks, appMode])

  const doCloseRow = useCallback(
    async (row: ScalpingPositionRow): Promise<boolean> => {
      if (row.netQty === 0) return true
      const legKey = `${row.exchange}:${row.symbol}:${row.product}`
      if (closingAllRef.current || closingKeysRef.current.has(legKey)) return false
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
        if (res.status !== 'success') {
          triggerScalpCue('error')
          if (appMode === 'live') showToast.error(res.message ?? 'Close failed', 'orders')
          refreshBooks()
          return false
        }
        triggerScalpCue('exit')
        reloadRules()
        if (res.remaining_quantity)
          showToast.warning('Partial exit. Remaining quantity ' + res.remaining_quantity, 'orders')
        refreshBooks()
        return res.confirmed === true && res.remaining_quantity === 0
      } catch (e) {
        triggerScalpCue('error')
        showToast.error(apiErrorMessage(e), 'orders')
        refreshBooks()
        return false
      } finally {
        closingKeysRef.current.delete(legKey)
        setClosingKeys(new Set(closingKeysRef.current))
      }
    },
    [refreshBooks, appMode, reloadRules]
  )

  const doCloseHalf = useCallback(
    async (row: ScalpingPositionRow): Promise<boolean> => {
      if (row.netQty === 0) return true
      const legKey = `${row.exchange}:${row.symbol}:${row.product}`
      if (closingAllRef.current || closingKeysRef.current.has(legKey)) return false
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
        if (res.status !== 'success') {
          triggerScalpCue('error')
          if (appMode === 'live') showToast.error(res.message ?? 'Half exit failed', 'orders')
          refreshBooks()
          return false
        }
        triggerScalpCue('exit')
        refreshBooks()
        return true
      } catch (e) {
        triggerScalpCue('error')
        showToast.error(apiErrorMessage(e), 'orders')
        refreshBooks()
        return false
      } finally {
        closingKeysRef.current.delete(legKey)
        setClosingKeys(new Set(closingKeysRef.current))
      }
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
      for (const fc of futContracts) {
        if (fc.symbol?.toUpperCase() === sym && fc.lotsize) return fc.lotsize
      }
      if (ceLeg?.symbol.toUpperCase() === sym && ceLeg.lotsize) return ceLeg.lotsize
      if (peLeg?.symbol.toUpperCase() === sym && peLeg.lotsize) return peLeg.lotsize
      if (singleLeg?.symbol.toUpperCase() === sym && singleLeg.lotsize) return singleLeg.lotsize
      return null
    },
    [chain, futContracts, ceLeg, peLeg, singleLeg]
  )

  const doBreakevenSL = useCallback(
    async (row: ScalpingPositionRow) => {
      if (row.netQty === 0 || row.avgPrice <= 0) return
      const side: ScalpingAction = row.netQty > 0 ? 'BUY' : 'SELL'
      const dec = priceDecimals(row.exchange)
      const tickStep = dec >= 4 ? 0.0025 : 0.05
      const scale = Math.round(1 / tickStep)
      const bePrice = Math.max(tickStep, Math.round(row.avgPrice * scale) / scale)
      const existing = findLegSL(slMap, row.symbol, row.exchange, row.product)
      const live = row.ltp > 0 ? row.ltp : bePrice
      if (
        !(await setSL({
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
            side === 'BUY'
              ? Math.max(row.avgPrice, live)
              : (existing?.highestPrice ?? row.avgPrice),
          lowestPrice:
            side === 'SELL'
              ? Math.min(row.avgPrice, live)
              : (existing?.lowestPrice ?? row.avgPrice),
          currentSl: bePrice,
          target: existing?.target ?? 0,
          active: true,
        }))
      )
        return
      triggerScalpCue('be')
      showToast.success(`SL moved to breakeven (${bePrice.toFixed(dec)})`, 'orders')
    },
    [slMap, setSL]
  )

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev
      saveScalpFeedbackEnabled(next)
      return next
    })
  }, [])

  const closeSideLegs = useCallback(
    async (side: OptionType) => {
      const openSide = positionRows.filter(
        (r) =>
          r.netQty !== 0 &&
          (r.exchange === 'NFO' ||
            r.exchange === 'BFO' ||
            r.exchange === 'MCX' ||
            r.exchange === 'CDS') &&
          r.symbol.toUpperCase().endsWith(side)
      )
      if (openSide.length === 0) {
        showToast.info(`No open ${side} position`, 'orders')
        return
      }
      await Promise.all(openSide.map((row) => doCloseRow(row)))
    },
    [positionRows, doCloseRow]
  )

  const stepStrike = useCallback(
    (side: OptionType, delta: -1 | 1) => {
      if (chain.length === 0) return
      const cur = side === 'CE' ? ceStrike : peStrike
      const setter = side === 'CE' ? setCeStrike : setPeStrike
      const idx = chain.findIndex((r) => String(r.strike) === cur)
      const base = idx >= 0 ? idx : Math.floor(chain.length / 2)
      const next = Math.max(0, Math.min(chain.length - 1, base + delta))
      setter(String(chain[next].strike))
    },
    [chain, ceStrike, peStrike]
  )

  const snapToAtm = useCallback(
    (side: OptionType) => {
      if (chainResp?.atm_strike == null) return
      const atm = String(chainResp.atm_strike)
      if (side === 'CE') setCeStrike(atm)
      else setPeStrike(atm)
    },
    [chainResp]
  )

  const selectInstrumentSlot = useCallback(
    (delta: -1 | 1) => {
      const next = cycleInstrumentSlot(underlying, delta)
      if (next.exchange !== exchange || isEquityExch) {
        pendingUnderlyingRef.current = next.underlying
        setExchange(next.exchange)
        setSegment('OPTIONS')
      } else {
        setUnderlying(next.underlying)
        setUnderlyingQuery('')
        setExpiry('')
        setCeStrike('')
        setPeStrike('')
        setInstrument(null)
      }
      showToast.info(`Slot: ${next.underlying} (${next.exchange})`)
    },
    [underlying, exchange, isEquityExch]
  )

  const handleFlipOpenSide = useCallback(async () => {
    if (!armed) {
      showToast.error('One-Click is disarmed — enable it to trade', 'orders')
      return
    }
    if (isSingle) {
      await submitOrder(singleLeg, 'BUY')
      return
    }
    const isOpt = (r: ScalpingPositionRow) =>
      r.netQty !== 0 &&
      (r.exchange === 'NFO' || r.exchange === 'BFO' || r.exchange === 'MCX' || r.exchange === 'CDS')
    const openCe = positionRows.filter((r) => isOpt(r) && r.symbol.toUpperCase().endsWith('CE'))
    const openPe = positionRows.filter((r) => isOpt(r) && r.symbol.toUpperCase().endsWith('PE'))
    if (openCe.length > 0 && openPe.length > 0) {
      showToast.warning('Both CE & PE open — exit one side before flipping', 'orders')
      return
    }
    if (openCe.length > 0) {
      if (!peLeg || !peLeg.lotsize) {
        showToast.error('Put leg unavailable to flip into', 'orders')
        return
      }
      const results = await Promise.all(openCe.map((row) => doCloseRow(row)))
      if (results.every(Boolean)) {
        lastFireRef.current = 0
        await submitOrder(peLeg, 'BUY')
      }
      return
    }
    if (openPe.length > 0) {
      if (!ceLeg || !ceLeg.lotsize) {
        showToast.error('Call leg unavailable to flip into', 'orders')
        return
      }
      const results = await Promise.all(openPe.map((row) => doCloseRow(row)))
      if (results.every(Boolean)) {
        lastFireRef.current = 0
        await submitOrder(ceLeg, 'BUY')
      }
      return
    }
    const targetSide = lastEntrySideRef.current === 'CE' ? peLeg : ceLeg
    await submitOrder(targetSide, 'BUY')
  }, [armed, isSingle, singleLeg, positionRows, doCloseRow, submitOrder, ceLeg, peLeg])

  const toggleDrawerTab = useCallback(
    (targetTab: DrawerTab) => {
      if (drawerOpen && drawerTab === targetTab) {
        setDrawerOpen(false)
      } else {
        setDrawerTab(targetTab)
        setDrawerOpen(true)
      }
    },
    [drawerOpen, drawerTab]
  )

  const cycleDrawerTabs = useCallback(() => {
    const order: DrawerTab[] = ['positions', 'orders', 'trades', 'capital']
    if (!drawerOpen) {
      setDrawerTab('positions')
      setDrawerOpen(true)
      return
    }
    const idx = order.indexOf(drawerTab)
    setDrawerTab(order[(idx + 1) % order.length])
  }, [drawerOpen, drawerTab])

  // Global keyboard shortcuts (arrows + F6/F7 + P/O/T/C/chart hotkeys)
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.repeat) return
      if (e.key === 'Escape') {
        if (guideOpen) {
          setGuideOpen(false)
          return
        }
        if (armedEntryPick) {
          setArmedEntryPick(null)
          return
        }
        if (drawTool) {
          setDrawTool(null)
          return
        }
        if (maximizedPane) {
          setMaximizedPane(null)
          return
        }
      }
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey ||
        (e.target instanceof Element &&
          e.target.closest(
            'input,textarea,select,[contenteditable=true],[role=combobox],[role=slider]'
          )) ||
        document.querySelector('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]')
      )
        return
      if (e.key === 'F6') {
        e.preventDefault()
        doCloseAll()
        return
      }
      if (e.key === 'F7') {
        e.preventDefault()
        doCancelAll()
        return
      }
      const lower = e.key.toLowerCase()
      if (lower === 'p') {
        e.preventDefault()
        toggleDrawerTab('positions')
        return
      }
      if (lower === 'o') {
        e.preventDefault()
        toggleDrawerTab('orders')
        return
      }
      if (lower === 't') {
        e.preventDefault()
        toggleDrawerTab('trades')
        return
      }
      if (lower === 'c') {
        e.preventDefault()
        toggleDrawerTab('capital')
        return
      }
      if (e.key === '?') {
        e.preventDefault()
        setGuideOpen((v) => !v)
        return
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        if (isEquityExch) setEquityShares((q) => q + 1)
        else setLots((n) => Math.min(MAX_LOTS, n + 1))
        return
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        if (isEquityExch) setEquityShares((q) => Math.max(1, q - 1))
        else setLots((n) => Math.max(1, n - 1))
        return
      }
      if (e.key === '1') {
        e.preventDefault()
        setChartTf('1m')
        return
      }
      if (e.key === '2') {
        e.preventDefault()
        setChartTf('5m')
        return
      }
      if (e.key === '3') {
        e.preventDefault()
        setChartTf('15m')
        return
      }
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault()
        setAlignNonce((n) => n + 1)
        return
      }
      if (lower === 'm') {
        e.preventDefault()
        const target = isSingle ? 'SINGLE' : 'INDEX'
        setMaximizedPane((cur) => (cur === target ? null : target))
        return
      }
      if (lower === 's') {
        e.preventDefault()
        const s = stateRef.current
        const targetLeg = s.segment !== 'OPTIONS' ? s.singleLeg : (s.ceLeg ?? s.peLeg)
        if (targetLeg) openLegSL(targetLeg)
        return
      }

      const s = stateRef.current
      if (s.segment !== 'OPTIONS') {
        switch (e.key) {
          case 'ArrowUp':
          case 'ArrowRight':
            e.preventDefault()
            submitOrder(s.singleLeg, 'BUY')
            return
          case 'ArrowDown':
          case 'ArrowLeft':
            e.preventDefault()
            submitOrder(s.singleLeg, 'SELL')
            return
          default:
            return
        }
      }
      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault()
          submitOrder(s.ceLeg, 'BUY')
          break
        case 'ArrowDown':
          e.preventDefault()
          submitOrder(s.ceLeg, 'SELL')
          break
        case 'ArrowRight':
          e.preventDefault()
          submitOrder(s.peLeg, 'BUY')
          break
        case 'ArrowLeft':
          e.preventDefault()
          submitOrder(s.peLeg, 'SELL')
          break
        default:
          break
      }
    },
    [
      submitOrder,
      doCloseAll,
      doCancelAll,
      armedEntryPick,
      drawTool,
      maximizedPane,
      guideOpen,
      toggleDrawerTab,
      isEquityExch,
      isSingle,
      openLegSL,
    ]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  // Gamepad / Joystick dispatch
  const handleGamepadAction = useCallback(
    (action: GamepadActionId) => {
      if (action === 'toggle_arm') {
        const next = !controllerArmed
        setControllerArmed(next)
        showToast.info(`Controller ${next ? 'ARMED' : 'MUTED'}`)
        return
      }
      if (!controllerArmed && !isActionAllowedWhenMuted(action)) {
        showToast.warning('Controller MUTED — press Start (#9) to arm', 'orders')
        return
      }
      if (document.querySelector('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]'))
        return
      switch (action) {
        case 'buy_ce':
          void submitOrder(isSingle ? singleLeg : ceLeg, 'BUY')
          break
        case 'buy_pe':
          void submitOrder(isSingle ? singleLeg : peLeg, isSingle ? 'SELL' : 'BUY')
          break
        case 'flip_side':
          void handleFlipOpenSide()
          break
        case 'exit_ce':
          void closeSideLegs('CE')
          break
        case 'exit_pe':
          void closeSideLegs('PE')
          break
        case 'exit_all':
          void doCloseAll()
          break
        case 'lots_inc':
          if (isEquityExch) setEquityShares((q) => q + 1)
          else setLots((n) => Math.min(MAX_LOTS, n + 1))
          break
        case 'lots_dec':
          if (isEquityExch) setEquityShares((q) => Math.max(1, q - 1))
          else setLots((n) => Math.max(1, n - 1))
          break
        case 'prev_slot':
          selectInstrumentSlot(-1)
          break
        case 'next_slot':
          selectInstrumentSlot(1)
          break
        case 'toggle_positions':
          toggleDrawerTab('positions')
          break
        case 'cycle_drawer_tab':
          cycleDrawerTabs()
          break
        case 'open_capital_tab':
          toggleDrawerTab('capital')
          break
        case 'align_charts':
          setAlignNonce((n) => n + 1)
          break
      }
    },
    [
      controllerArmed,
      isSingle,
      singleLeg,
      ceLeg,
      peLeg,
      isEquityExch,
      submitOrder,
      handleFlipOpenSide,
      closeSideLegs,
      doCloseAll,
      selectInstrumentSlot,
      toggleDrawerTab,
      cycleDrawerTabs,
    ]
  )

  const handleCaptureButton = useCallback(
    (buttonIndex: number) => {
      if (!capturingAction) return
      setBindings((prev) => ({ ...prev, [buttonIndex]: capturingAction }))
      showToast.success(
        `Bound button #${buttonIndex} → ${getGamepadActionMeta(capturingAction).label}`
      )
      setCapturingAction(null)
    },
    [capturingAction]
  )

  const gamepad = useGamepadScalper({
    bindings,
    capturing: capturingAction !== null,
    onAction: handleGamepadAction,
    onCaptureButton: handleCaptureButton,
  })

  const ceLotsQty = isEquityExch ? equityShares : lots * (ceLeg?.lotsize || 0)
  const peLotsQty = isEquityExch ? equityShares : lots * (peLeg?.lotsize || 0)
  const singleQty = isEquityExch ? equityShares : lots * (singleLeg?.lotsize || 0)

  const spotUp = (underlyingTick?.change_percent ?? underlyingTick?.change ?? 0) >= 0
  const spotDec = priceDecimals(underlyingExch)
  const ceDec = priceDecimals(ceLeg?.exchange ?? foExchange)
  const peDec = priceDecimals(peLeg?.exchange ?? foExchange)
  const predefActive = predefSlOn || predefTgtOn

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#10141A] text-[#DFE2EB] select-none">
      {/* Slim Single-Line Top Strip */}
      <header
        hidden={focused}
        className={
          focused
            ? 'hidden'
            : 'shrink-0 border-b border-[#2D3137] bg-[#181C22] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2'
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/dashboard"
            title="Back to Dashboard"
            className="inline-flex h-7 items-center gap-1 rounded border border-[#2D3137] bg-[#10141A] px-2 text-xs text-[#86948A] hover:text-[#DFE2EB]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </Link>

          <div className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                isAuthenticated ? 'bg-[#10B981]' : isConnected ? 'bg-[#F59E0B]' : 'bg-[#EF4444]'
              }`}
              title={
                isFallbackMode ? 'Polling (REST)' : isAuthenticated ? 'Live WebSocket' : 'Offline'
              }
            />
            <span className="font-mono text-[11px] font-semibold text-[#86948A]">
              {isFallbackMode ? 'REST' : isAuthenticated ? 'Feed · WS' : 'Feed off'}
            </span>
          </div>

          <Select value={exchange} onValueChange={(v) => setExchange(v as ScalpingExchange)}>
            <SelectTrigger className="h-7 w-[74px] border-[#2D3137] bg-[#10141A] px-2 font-mono text-xs text-[#DFE2EB]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
              {EXCHANGES.map((x) => (
                <SelectItem key={x} value={x} className="font-mono text-xs">
                  {x}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={segment}
            onValueChange={(v) => {
              const nextSeg = v as Segment
              setSegment(nextSeg)
              if (nextSeg === 'OPTIONS') {
                setInstrument(null)
              } else {
                setCeStrike('')
                setPeStrike('')
              }
            }}
          >
            <SelectTrigger className="h-7 w-[92px] border-[#2D3137] bg-[#10141A] px-2 text-xs text-[#DFE2EB]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
              {isEquityExch ? (
                <SelectItem value="EQUITY" className="text-xs">
                  Equity
                </SelectItem>
              ) : (
                <>
                  <SelectItem value="OPTIONS" className="text-xs">
                    Options
                  </SelectItem>
                  <SelectItem value="FUTURES" className="text-xs">
                    Futures
                  </SelectItem>
                </>
              )}
            </SelectContent>
          </Select>

          {isEquityExch ? (
            <div className="relative">
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={instrument?.symbol ?? 'Search stock…'}
                className="h-7 w-40 border-[#2D3137] bg-[#10141A] px-2 font-mono text-xs text-[#DFE2EB] placeholder:text-[#86948A]"
              />
              {equityResults.length > 0 && (
                <div className="absolute left-0 z-30 mt-1 max-h-60 w-60 overflow-auto rounded border border-[#2D3137] bg-[#181C22] shadow-lg">
                  {equityResults.slice(0, 25).map((r) => (
                    <button
                      type="button"
                      key={`${r.exchange}:${r.symbol}`}
                      className="block w-full px-2.5 py-1.5 text-left font-mono text-xs text-[#DFE2EB] hover:bg-[#262A31]"
                      onClick={() => {
                        setInstrument(r)
                        setSearchQuery('')
                      }}
                    >
                      {r.symbol}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="relative">
              <Input
                value={underlyingOpen ? underlyingQuery : underlying}
                placeholder="Underlying…"
                onFocus={() => {
                  setUnderlyingQuery('')
                  setUnderlyingOpen(true)
                }}
                onChange={(e) => setUnderlyingQuery(e.target.value)}
                onBlur={() => window.setTimeout(() => setUnderlyingOpen(false), 150)}
                className="h-7 w-32 border-[#2D3137] bg-[#10141A] px-2 font-mono text-xs font-semibold text-[#DFE2EB]"
              />
              {underlyingOpen && underlyingMatches.length > 0 && (
                <div className="absolute left-0 z-30 mt-1 max-h-72 w-44 overflow-auto rounded border border-[#2D3137] bg-[#181C22] shadow-lg">
                  {underlyingMatches.map((nm) => (
                    <button
                      type="button"
                      key={nm}
                      className={`block w-full px-2.5 py-1.5 text-left font-mono text-xs hover:bg-[#262A31] ${
                        nm === underlying ? 'bg-[#262A31] text-[#4EDEA3]' : 'text-[#DFE2EB]'
                      }`}
                      onMouseDown={(ev) => ev.preventDefault()}
                      onClick={() => {
                        setUnderlying(nm)
                        setUnderlyingQuery('')
                        setUnderlyingOpen(false)
                        setExpiry('')
                        setCeStrike('')
                        setPeStrike('')
                        setInstrument(null)
                      }}
                    >
                      {nm}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {optionsMode && (
            <Select value={expiry} onValueChange={setExpiry} disabled={!underlying}>
              <SelectTrigger className="h-7 w-[108px] border-[#2D3137] bg-[#10141A] px-2 font-mono text-xs text-[#DFE2EB]">
                <SelectValue placeholder="Expiry" />
              </SelectTrigger>
              <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                {expiries.map((e) => (
                  <SelectItem key={e} value={e} className="font-mono text-xs">
                    {e}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {!isEquityExch && segment === 'FUTURES' && (
            <Select
              value={instrument?.symbol ?? ''}
              disabled={!underlying || futContracts.length === 0}
              onValueChange={(sym) => {
                const c = futContracts.find((x) => x.symbol === sym)
                if (c) {
                  setInstrument({
                    symbol: c.symbol,
                    exchange,
                    lotsize: c.lotsize,
                    name: underlying,
                  })
                }
              }}
            >
              <SelectTrigger className="h-7 w-[112px] border-[#2D3137] bg-[#10141A] px-2 font-mono text-xs text-[#DFE2EB]">
                <SelectValue placeholder="Expiry" />
              </SelectTrigger>
              <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                {futContracts.map((c) => (
                  <SelectItem key={c.symbol} value={c.symbol} className="font-mono text-xs">
                    {c.expiry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="inline-flex items-center rounded border border-[#2D3137] bg-[#10141A] p-0.5">
            {CHART_TIMEFRAMES.map((tf) => (
              <button
                type="button"
                key={tf}
                onClick={() => setChartTf(tf)}
                className={`rounded-sm px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                  chartTf === tf
                    ? 'bg-[#3C4A42] text-[#4EDEA3]'
                    : 'text-[#86948A] hover:text-[#DFE2EB]'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {!isSingle && (
            <button
              type="button"
              onClick={() => setAlignNonce((n) => n + 1)}
              title="Align all 3 charts to the latest 60 candles"
              className="h-7 rounded border border-[#2D3137] bg-[#10141A] px-2 font-mono text-[11px] font-semibold text-[#86948A] transition-colors hover:border-[#4EDEA3]/50 hover:text-[#4EDEA3]"
            >
              Align
            </button>
          )}

          <ChartThemePicker value={chartTheme} onChange={setChartTheme} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={product} onValueChange={(v) => setProduct(v as ScalpingProduct)}>
            <SelectTrigger className="h-7 w-[78px] border-[#2D3137] bg-[#10141A] px-2 font-mono text-xs text-[#DFE2EB]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
              <SelectItem value="MIS" className="font-mono text-xs">
                MIS
              </SelectItem>
              {segment !== 'EQUITY' && (
                <SelectItem value="NRML" className="font-mono text-xs">
                  NRML
                </SelectItem>
              )}
              {segment === 'EQUITY' && (
                <SelectItem value="CNC" className="font-mono text-xs">
                  CNC
                </SelectItem>
              )}
            </SelectContent>
          </Select>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium ${
                  predefActive
                    ? 'border-[#4EDEA3]/60 bg-[#3C4A42]/50 text-[#4EDEA3]'
                    : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                SL/TGT
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-64 space-y-3 border-[#2D3137] bg-[#181C22] p-3 text-[#DFE2EB]">
              <div className="text-xs font-semibold">Auto SL &amp; Target on Entry</div>
              <div className="flex items-center gap-1.5">
                <Checkbox checked={predefSlOn} onCheckedChange={(v) => setPredefSlOn(v === true)} />
                <span className="w-10 text-xs text-[#86948A]">SL</span>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!predefSlOn}
                  value={predefSlValue}
                  onChange={(e) => setPredefSlValue(e.target.value)}
                  placeholder="0"
                  className="h-7 w-20 border-[#2D3137] bg-[#10141A] text-xs"
                />
                <Select
                  value={predefSlUnit}
                  onValueChange={(v) => setPredefSlUnit(v as 'PTS' | 'PCT')}
                >
                  <SelectTrigger className="h-7 w-16 border-[#2D3137] bg-[#10141A] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                    <SelectItem value="PTS">Pts</SelectItem>
                    <SelectItem value="PCT">%</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-1.5">
                <Checkbox
                  checked={predefTgtOn}
                  onCheckedChange={(v) => setPredefTgtOn(v === true)}
                />
                <span className="w-10 text-xs text-[#86948A]">TGT</span>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!predefTgtOn}
                  value={predefTgtValue}
                  onChange={(e) => setPredefTgtValue(e.target.value)}
                  placeholder="0"
                  className="h-7 w-20 border-[#2D3137] bg-[#10141A] text-xs"
                />
                <Select
                  value={predefTgtUnit}
                  onValueChange={(v) => setPredefTgtUnit(v as 'PTS' | 'PCT')}
                >
                  <SelectTrigger className="h-7 w-16 border-[#2D3137] bg-[#10141A] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                    <SelectItem value="PTS">Pts</SelectItem>
                    <SelectItem value="PCT">%</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-[62px] pl-5 text-xs text-[#86948A]">Trail</span>
                <Input
                  type="number"
                  inputMode="decimal"
                  disabled={!predefSlOn}
                  value={predefTrailStep}
                  onChange={(e) => setPredefTrailStep(e.target.value)}
                  placeholder="0 (optional step)"
                  className="h-7 flex-1 border-[#2D3137] bg-[#10141A] text-xs"
                />
              </div>
            </PopoverContent>
          </Popover>

          <button
            type="button"
            onClick={() => setControllerDialogOpen(true)}
            className={`inline-flex h-7 items-center gap-1.5 rounded border px-2 font-mono text-[11px] font-semibold ${
              gamepad.connected
                ? controllerArmed
                  ? 'border-[#10B981]/60 bg-[#003824] text-[#4EDEA3]'
                  : 'border-[#F59E0B]/60 bg-[#2A1700] text-[#FFB95F]'
                : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
            }`}
            title="Configure Gamepad / Joystick bindings"
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            {gamepad.connected ? (controllerArmed ? 'PAD ARMED' : 'PAD MUTED') : 'PAD'}
          </button>

          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            title="View Keyboard Shortcuts, Controller Bindings & Risk Guard Rules (?)"
            aria-label="Shortcuts and Risk Guard rules"
            className="inline-flex h-7 items-center gap-1 rounded border border-[#2D3137] bg-[#10141A] px-2 font-mono text-[11px] font-semibold text-[#86948A] transition-colors hover:border-[#4EDEA3]/50 hover:text-[#DFE2EB]"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#4EDEA3]" />
            <span className="hidden lg:inline">Rules</span>
          </button>

          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
              appMode === 'analyzer' ? 'bg-[#2A1700] text-[#FFB95F]' : 'bg-[#93000A] text-[#FFDAD6]'
            }`}
          >
            {appMode === 'analyzer' ? 'Sandbox' : 'Live'}
          </span>

          <label className="flex cursor-pointer items-center gap-1.5 rounded border border-[#2D3137] bg-[#10141A] px-2 py-0.5">
            <Switch checked={armed} onCheckedChange={setArmed} />
            <span
              className={`font-mono text-[11px] font-bold ${
                armed ? 'text-[#EF4444]' : 'text-[#86948A]'
              }`}
            >
              {armed ? 'ARMED' : 'Manual off'}
            </span>
          </label>
        </div>
      </header>

      <RiskLockBanner riskGuard={riskGuard} />

      {/* Feed Warning Banner (only if not authenticated) */}
      {!isAuthenticated && (
        <div className="shrink-0 border-b border-[#EF4444]/40 bg-[#93000A]/30 px-3 py-1 text-center text-xs text-[#FFB4AB]">
          {isFallbackMode
            ? 'WebSocket paused — using REST quote polling.'
            : isConnected
              ? 'Reconnecting live market-data stream…'
              : 'Market-data feed disconnected — reconnecting…'}
        </div>
      )}

      {/* Full-Height Chart Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto bg-[#0A0E14] p-1.5 md:overflow-hidden">
        <Suspense
          fallback={<div className="h-full w-full rounded border border-[#2D3137] bg-[#10141A]" />}
        >
          {isSingle ? (
            <section
              className={
                maximizedPane === 'SINGLE'
                  ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#10141A]'
                  : `flex h-full flex-col overflow-hidden rounded border bg-[#10141A] ${
                      singlePos ? 'border-[#10B981]/60' : 'border-[#2D3137]'
                    }`
              }
            >
              {maximizedPane !== 'SINGLE' && (
                <div className="flex shrink-0 items-center justify-between border-b border-[#2D3137] bg-[#181C22] px-2.5 py-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#DFE2EB]">
                      {singleLeg?.symbol ?? 'Select instrument'} · {chartTf}
                    </span>
                    {singlePos && (
                      <button
                        type="button"
                        onClick={() => setDrawerOpen(true)}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                          singlePos.totalPnl >= 0
                            ? 'bg-[#003824] text-[#4EDEA3]'
                            : 'bg-[#410002] text-[#FFB4AB]'
                        }`}
                      >
                        {singlePos.netQty > 0 ? `+${singlePos.netQty}` : singlePos.netQty} ·{' '}
                        {singlePos.totalPnl >= 0 ? '+' : ''}
                        {singlePos.totalPnl.toFixed(0)}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#4EDEA3] tabular-nums">
                      {singleTick?.ltp != null
                        ? singleTick.ltp.toFixed(priceDecimals(singleLeg?.exchange))
                        : '—'}
                    </span>
                    {singleLeg && (
                      <button
                        type="button"
                        onClick={() =>
                          openLegSL(singleLeg, singlePos?.product as ScalpingProduct | undefined)
                        }
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          (singleEffectiveSL ?? singleSL)
                            ? 'border-[#FFB4AB]/50 bg-[#93000A]/50 text-[#FFB4AB]'
                            : 'border-[#2D3137] bg-[#10141A] text-[#DFE2EB] hover:bg-[#262A31]'
                        }`}
                      >
                        {(singleEffectiveSL ?? singleSL)
                          ? formatSLBadge(
                              singleEffectiveSL ?? singleSL,
                              priceDecimals(singleLeg.exchange)
                            )
                          : 'Set SL'}
                      </button>
                    )}
                    <button
                      type="button"
                      title="Maximize chart fullscreen with drawing tools"
                      onClick={() => {
                        setDrawTool(null)
                        setArmedEntryPick(null)
                        setMaximizedPane('SINGLE')
                      }}
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}
              <div className="relative flex-1 min-h-0">
                {maximizedPane === 'SINGLE' && (
                  <ChartDrawToolbar
                    title={singleLeg?.symbol ?? 'Chart'}
                    ltpText={
                      singleTick?.ltp != null
                        ? singleTick.ltp.toFixed(priceDecimals(singleLeg?.exchange))
                        : undefined
                    }
                    activeTool={drawTool}
                    onSelectTool={(t) => {
                      setArmedEntryPick(null)
                      setDrawTool(t)
                    }}
                    onUndo={() => singleDrawApiRef.current?.undo()}
                    onClearDrawings={() => singleDrawApiRef.current?.clearAll()}
                    onExitMaximize={() => {
                      setMaximizedPane(null)
                      setDrawTool(null)
                      setArmedEntryPick(null)
                    }}
                  />
                )}
                <ScalpChart
                  symbol={singleLeg?.symbol ?? ''}
                  exchange={singleLeg?.exchange ?? ''}
                  interval={chartTf}
                  title={segment === 'EQUITY' ? 'Equity' : 'Futures'}
                  showOhlc={false}
                  visibleBars={80}
                  positionLine={toPositionLine(
                    singlePos,
                    singleEffectiveSL ?? singleSL,
                    singleLeg?.tickSize
                  )}
                  onUpdateLevels={
                    singleLeg && singlePos
                      ? (patch) =>
                          handleChartLevelUpdate(
                            singleLeg,
                            singlePos,
                            singleEffectiveSL ?? singleSL,
                            patch
                          )
                      : undefined
                  }
                  onClearLevel={
                    singleEffectiveSL || singleSL
                      ? (which) => handleChartLevelClear(singleEffectiveSL ?? singleSL, which)
                      : undefined
                  }
                  onInvalidLevel={(msg) => showToast.error(msg, 'orders')}
                  enableDrawings={maximizedPane === 'SINGLE'}
                  activeDrawTool={maximizedPane === 'SINGLE' ? drawTool : null}
                  onDrawToolChange={setDrawTool}
                  drawApiRef={singleDrawApiRef}
                  themeId={chartTheme}
                />
              </div>
            </section>
          ) : (
            <div
              className="grid h-full grid-cols-1 gap-1.5 md:grid-cols-[var(--scalp-panes)]"
              style={
                {
                  '--scalp-panes': 'minmax(0,1fr) ' + centerWidth + '% minmax(0,1fr)',
                } as React.CSSProperties
              }
            >
              {/* LEFT PANE: CALL (CE) */}
              <section
                aria-label="Call option chart"
                className={
                  maximizedPane === 'CE'
                    ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#10141A]'
                    : `flex min-h-0 flex-col overflow-hidden rounded border bg-[#10141A] transition-colors ${
                        cePos ? 'border-[#10B981]/60' : 'border-[#2D3137]'
                      }`
                }
              >
                {maximizedPane !== 'CE' && (
                  <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[#2D3137] bg-[#181C22] px-2 py-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <span className="rounded bg-[#003824] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#4EDEA3]">
                        CE
                      </span>
                      <button
                        type="button"
                        onClick={() => stepStrike('CE', -1)}
                        disabled={chain.length === 0}
                        aria-label="Previous Call strike"
                        className="inline-flex h-6 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] font-mono text-xs text-[#DFE2EB] hover:bg-[#262A31] disabled:opacity-40"
                      >
                        −
                      </button>
                      <Select
                        value={ceStrike}
                        onValueChange={setCeStrike}
                        disabled={chain.length === 0}
                      >
                        <SelectTrigger className="h-6 w-[108px] border-[#2D3137] bg-[#10141A] px-1.5 font-mono text-xs font-semibold text-[#DFE2EB]">
                          <SelectValue placeholder="Strike" />
                        </SelectTrigger>
                        <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                          {chain.map((r) => (
                            <SelectItem
                              key={`ce-${r.strike}`}
                              value={String(r.strike)}
                              className="font-mono text-xs"
                            >
                              {r.strike} {r.ce.label ? `(${r.ce.label})` : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <button
                        type="button"
                        onClick={() => stepStrike('CE', 1)}
                        disabled={chain.length === 0}
                        aria-label="Next Call strike"
                        className="inline-flex h-6 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] font-mono text-xs text-[#DFE2EB] hover:bg-[#262A31] disabled:opacity-40"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => snapToAtm('CE')}
                        disabled={chainResp?.atm_strike == null}
                        title="Snap Call to ATM"
                        className="h-6 rounded border border-[#2D3137] bg-[#10141A] px-1.5 font-mono text-[10px] font-semibold text-[#86948A] hover:text-[#4EDEA3]"
                      >
                        ATM
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {cePos && (
                        <button
                          type="button"
                          onClick={() => setDrawerOpen(true)}
                          title="Open position for Call leg"
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                            cePos.totalPnl >= 0
                              ? 'bg-[#003824] text-[#4EDEA3]'
                              : 'bg-[#410002] text-[#FFB4AB]'
                          }`}
                        >
                          {cePos.netQty > 0 ? `+${cePos.netQty}` : cePos.netQty} ·{' '}
                          {cePos.totalPnl >= 0 ? '+' : ''}
                          {cePos.totalPnl.toFixed(0)}
                        </button>
                      )}
                      {ceLeg && (
                        <button
                          type="button"
                          onClick={() =>
                            openLegSL(ceLeg, cePos?.product as ScalpingProduct | undefined)
                          }
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            (ceEffectiveSL ?? ceSL)
                              ? 'border-[#FFB4AB]/50 bg-[#93000A]/50 text-[#FFB4AB]'
                              : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                          }`}
                        >
                          {formatSLBadge(ceEffectiveSL ?? ceSL)}
                        </button>
                      )}
                      <span className="font-mono text-xs font-bold text-[#4EDEA3] tabular-nums">
                        {ceTick?.ltp != null ? ceTick.ltp.toFixed(ceDec) : '—'}
                      </span>
                      <button
                        type="button"
                        title="Maximize Call chart fullscreen with drawing tools"
                        onClick={() => {
                          setDrawTool(null)
                          setArmedEntryPick(null)
                          setMaximizedPane('CE')
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
                <div className="relative flex-1 min-h-0">
                  {maximizedPane === 'CE' && (
                    <ChartDrawToolbar
                      title={ceLeg?.symbol ?? 'Call (CE)'}
                      ltpText={ceTick?.ltp != null ? ceTick.ltp.toFixed(ceDec) : undefined}
                      activeTool={drawTool}
                      onSelectTool={(t) => {
                        setArmedEntryPick(null)
                        setDrawTool(t)
                      }}
                      onUndo={() => ceDrawApiRef.current?.undo()}
                      onClearDrawings={() => ceDrawApiRef.current?.clearAll()}
                      onExitMaximize={() => {
                        setMaximizedPane(null)
                        setDrawTool(null)
                        setArmedEntryPick(null)
                      }}
                    />
                  )}
                  <ScalpChart
                    symbol={ceLeg?.symbol ?? ''}
                    exchange={ceLeg?.exchange ?? ''}
                    interval={chartTf}
                    title="Call (CE)"
                    showOhlc={false}
                    visibleBars={60}
                    linkGroup={chartLinkGroup}
                    alignNonce={alignNonce}
                    positionLine={toPositionLine(cePos, ceEffectiveSL ?? ceSL, ceLeg?.tickSize)}
                    onUpdateLevels={
                      ceLeg && cePos
                        ? (patch) =>
                            handleChartLevelUpdate(ceLeg, cePos, ceEffectiveSL ?? ceSL, patch)
                        : undefined
                    }
                    onClearLevel={
                      ceEffectiveSL || ceSL
                        ? (which) => handleChartLevelClear(ceEffectiveSL ?? ceSL, which)
                        : undefined
                    }
                    onInvalidLevel={(msg) => showToast.error(msg, 'orders')}
                    enableDrawings={maximizedPane === 'CE'}
                    activeDrawTool={maximizedPane === 'CE' ? drawTool : null}
                    onDrawToolChange={setDrawTool}
                    drawApiRef={ceDrawApiRef}
                    themeId={chartTheme}
                  />
                </div>
              </section>

              {/* MIDDLE PANE: INDEX */}
              <section
                aria-label="Index chart"
                className={
                  maximizedPane === 'INDEX'
                    ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#10141A]'
                    : 'flex min-h-0 flex-col overflow-hidden rounded border border-[#2D3137] bg-[#10141A]'
                }
              >
                {maximizedPane !== 'INDEX' && (
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#2D3137] bg-[#181C22] px-2 py-1">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => selectInstrumentSlot(-1)}
                        title="Previous Instrument Slot (D-Pad Left)"
                        className="inline-flex h-6 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono text-xs font-bold text-[#DFE2EB]">
                        {underlying || 'INDEX'}
                      </span>
                      <button
                        type="button"
                        onClick={() => selectInstrumentSlot(1)}
                        title="Next Instrument Slot (D-Pad Right)"
                        className="inline-flex h-6 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono text-[10px] text-[#86948A]">
                        {underlyingExch} · {chartTf}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() => setSpotEntryOpen(true)}
                        disabled={!underlyingSym || !expiry || riskLocked}
                        title="Set server-side Spot Auto-Entry line (Buy ATM CE / PE)"
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                          activeSpotEntries.length > 0
                            ? 'border-[#38BDF8]/60 bg-[#0C4A6E]/70 text-[#7DD3FC] hover:bg-[#0C4A6E]'
                            : 'border-[#2D3137] bg-[#10141A] text-[#38BDF8] hover:bg-[#262A31]'
                        }`}
                      >
                        {activeSpotEntries.length > 0
                          ? `Entry (${activeSpotEntries.length})`
                          : 'Entry'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIndexTriggerOpen(true)}
                        disabled={!underlyingSym || openPositionsCount === 0}
                        title={
                          openPositionsCount === 0
                            ? 'Open a position to set Spot SL/TP'
                            : 'Choose open positions to set individual Spot SL/TP on index chart'
                        }
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                          activeSpotTriggerItems.length > 0
                            ? 'border-[#4EDEA3]/50 bg-[#003824]/70 text-[#4EDEA3] hover:bg-[#003824]'
                            : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                        }`}
                      >
                        {activeSpotTriggerItems.length > 0
                          ? `Spot (${activeSpotTriggerItems.length})`
                          : 'Spot SL/TP'}
                      </button>
                      <button
                        type="button"
                        aria-pressed={showIndexLevels}
                        onClick={() => setShowIndexLevels((v) => !v)}
                        title="Toggle 00/50 scale markers & daily +/-50/+/-100 point lines"
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                          showIndexLevels
                            ? 'border-[#94A3B8]/60 bg-[#1E293B] text-[#E2E8F0]'
                            : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                        }`}
                      >
                        50s
                      </button>
                      {optionsMode && (
                        <button
                          type="button"
                          aria-pressed={showOiProfile}
                          onClick={() => setShowOiProfile((v) => !v)}
                          title="Toggle live Call/Put OI bars + OI Support & Resistance (30s refresh)"
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                            showOiProfile
                              ? 'border-[#38BDF8]/60 bg-[#0C2D48] text-[#7DD3FC]'
                              : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                          }`}
                        >
                          OI
                        </button>
                      )}
                      <span className="text-xs font-bold text-[#DFE2EB]">
                        {underlyingTick?.ltp != null ? underlyingTick.ltp.toFixed(spotDec) : '—'}
                      </span>
                      {underlyingTick?.change_percent != null && (
                        <span
                          className={`text-[11px] font-semibold ${
                            spotUp ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                          }`}
                        >
                          {spotUp ? '+' : ''}
                          {underlyingTick.change_percent.toFixed(2)}%
                        </span>
                      )}
                      <button
                        type="button"
                        title="Maximize Index chart fullscreen with drawing tools & Auto-Entry"
                        onClick={() => {
                          setDrawTool(null)
                          setMaximizedPane('INDEX')
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
                <div className="relative flex-1 min-h-0">
                  {maximizedPane === 'INDEX' && (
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
                      onExitMaximize={() => {
                        setMaximizedPane(null)
                        setDrawTool(null)
                        setArmedEntryPick(null)
                      }}
                      isIndexPane
                      armedEntryOption={armedEntryPick?.optionType ?? null}
                      onToggleArmEntry={(opt) => {
                        setDrawTool(null)
                        setArmedEntryPick((cur) =>
                          cur?.optionType === opt ? null : { optionType: opt, slPts: 25, tpPts: 50 }
                        )
                      }}
                      onOpenEntryDialog={() => {
                        if (riskLocked) {
                          showToast.error(
                            `Entry blocked: ${riskLockReason || 'Daily risk limit reached'}`,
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
                      onToggleOiProfile={
                        optionsMode ? () => setShowOiProfile((v) => !v) : undefined
                      }
                    />
                  )}
                  {armedEntryPick && maximizedPane !== 'INDEX' && (
                    <div className="pointer-events-auto absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-2 rounded border border-[#38BDF8] bg-[#0C4A6E]/90 px-2.5 py-1 font-mono text-[11px] text-[#E0F2FE] shadow-lg backdrop-blur-sm">
                      <span>Click chart to place BUY ATM {armedEntryPick.optionType}</span>
                      <button
                        type="button"
                        onClick={() => setArmedEntryPick(null)}
                        className="rounded bg-[#1E293B] px-1.5 py-0.5 text-[10px] hover:bg-[#334155]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <ScalpChart
                    symbol={underlyingSym}
                    exchange={underlyingExch}
                    interval={chartTf}
                    title={underlying || 'Underlying'}
                    showOhlc={false}
                    visibleBars={60}
                    linkGroup={chartLinkGroup}
                    alignNonce={alignNonce}
                    themeId={chartTheme}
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

              {/* RIGHT PANE: PUT (PE) */}
              <section
                aria-label="Put option chart"
                className={
                  maximizedPane === 'PE'
                    ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#10141A]'
                    : `flex min-h-0 flex-col overflow-hidden rounded border bg-[#10141A] transition-colors ${
                        pePos ? 'border-[#10B981]/60' : 'border-[#2D3137]'
                      }`
                }
              >
                {maximizedPane !== 'PE' && (
                  <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[#2D3137] bg-[#181C22] px-2 py-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <span className="rounded bg-[#410002] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FFB4AB]">
                        PE
                      </span>
                      <button
                        type="button"
                        onClick={() => stepStrike('PE', -1)}
                        disabled={chain.length === 0}
                        aria-label="Previous Put strike"
                        className="inline-flex h-6 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] font-mono text-xs text-[#DFE2EB] hover:bg-[#262A31] disabled:opacity-40"
                      >
                        −
                      </button>
                      <Select
                        value={peStrike}
                        onValueChange={setPeStrike}
                        disabled={chain.length === 0}
                      >
                        <SelectTrigger className="h-6 w-[108px] border-[#2D3137] bg-[#10141A] px-1.5 font-mono text-xs font-semibold text-[#DFE2EB]">
                          <SelectValue placeholder="Strike" />
                        </SelectTrigger>
                        <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                          {chain.map((r) => (
                            <SelectItem
                              key={`pe-${r.strike}`}
                              value={String(r.strike)}
                              className="font-mono text-xs"
                            >
                              {r.strike} {r.pe.label ? `(${r.pe.label})` : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <button
                        type="button"
                        onClick={() => stepStrike('PE', 1)}
                        disabled={chain.length === 0}
                        aria-label="Next Put strike"
                        className="inline-flex h-6 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] font-mono text-xs text-[#DFE2EB] hover:bg-[#262A31] disabled:opacity-40"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => snapToAtm('PE')}
                        disabled={chainResp?.atm_strike == null}
                        title="Snap Put to ATM"
                        className="h-6 rounded border border-[#2D3137] bg-[#10141A] px-1.5 font-mono text-[10px] font-semibold text-[#86948A] hover:text-[#FFB4AB]"
                      >
                        ATM
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {pePos && (
                        <button
                          type="button"
                          onClick={() => setDrawerOpen(true)}
                          title="Open position for Put leg"
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                            pePos.totalPnl >= 0
                              ? 'bg-[#003824] text-[#4EDEA3]'
                              : 'bg-[#410002] text-[#FFB4AB]'
                          }`}
                        >
                          {pePos.netQty > 0 ? `+${pePos.netQty}` : pePos.netQty} ·{' '}
                          {pePos.totalPnl >= 0 ? '+' : ''}
                          {pePos.totalPnl.toFixed(0)}
                        </button>
                      )}
                      {peLeg && (
                        <button
                          type="button"
                          onClick={() =>
                            openLegSL(peLeg, pePos?.product as ScalpingProduct | undefined)
                          }
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            (peEffectiveSL ?? peSL)
                              ? 'border-[#FFB4AB]/50 bg-[#93000A]/50 text-[#FFB4AB]'
                              : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
                          }`}
                        >
                          {formatSLBadge(peEffectiveSL ?? peSL)}
                        </button>
                      )}
                      <span className="font-mono text-xs font-bold text-[#FFB4AB] tabular-nums">
                        {peTick?.ltp != null ? peTick.ltp.toFixed(peDec) : '—'}
                      </span>
                      <button
                        type="button"
                        title="Maximize Put chart fullscreen with drawing tools"
                        onClick={() => {
                          setDrawTool(null)
                          setArmedEntryPick(null)
                          setMaximizedPane('PE')
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
                <div className="relative flex-1 min-h-0">
                  {maximizedPane === 'PE' && (
                    <ChartDrawToolbar
                      title={peLeg?.symbol ?? 'Put (PE)'}
                      ltpText={peTick?.ltp != null ? peTick.ltp.toFixed(peDec) : undefined}
                      activeTool={drawTool}
                      onSelectTool={(t) => {
                        setArmedEntryPick(null)
                        setDrawTool(t)
                      }}
                      onUndo={() => peDrawApiRef.current?.undo()}
                      onClearDrawings={() => peDrawApiRef.current?.clearAll()}
                      onExitMaximize={() => {
                        setMaximizedPane(null)
                        setDrawTool(null)
                        setArmedEntryPick(null)
                      }}
                    />
                  )}
                  <ScalpChart
                    symbol={peLeg?.symbol ?? ''}
                    exchange={peLeg?.exchange ?? ''}
                    interval={chartTf}
                    title="Put (PE)"
                    showOhlc={false}
                    visibleBars={60}
                    linkGroup={chartLinkGroup}
                    alignNonce={alignNonce}
                    positionLine={toPositionLine(pePos, peEffectiveSL ?? peSL, peLeg?.tickSize)}
                    onUpdateLevels={
                      peLeg && pePos
                        ? (patch) =>
                            handleChartLevelUpdate(peLeg, pePos, peEffectiveSL ?? peSL, patch)
                        : undefined
                    }
                    onClearLevel={
                      peEffectiveSL || peSL
                        ? (which) => handleChartLevelClear(peEffectiveSL ?? peSL, which)
                        : undefined
                    }
                    onInvalidLevel={(msg) => showToast.error(msg, 'orders')}
                    enableDrawings={maximizedPane === 'PE'}
                    activeDrawTool={maximizedPane === 'PE' ? drawTool : null}
                    onDrawToolChange={setDrawTool}
                    drawApiRef={peDrawApiRef}
                    themeId={chartTheme}
                  />
                </div>
              </section>
            </div>
          )}
        </Suspense>
      </main>

      <ExecutionBar
        key={appMode}
        rows={openPositionRows}
        risk={riskGuard}
        unavailable={riskUnavailable}
        mode={appMode === 'analyzer' ? 'analyze' : 'live'}
        entries={Object.values(entryMap)}
        busy={closingAll || closingKeys.size > 0}
        lotSize={lotSizeForRow}
        onHalf={doCloseHalf}
        onBE={doBreakevenSL}
        onExit={doCloseRow}
        onCancel={deleteIndexEntry}
        onRefresh={() => {
          reloadRules()
          refreshBooks()
          void refreshRiskGuard()
        }}
        armed={armed}
        onDisarm={() => {
          setArmed(false)
          setArmedEntryPick(null)
        }}
        warning={[stops.warning, triggers.warning, entries.warning].filter(Boolean).join(' · ')}
        pending={[
          ...Object.values(stops.pending),
          ...Object.values(triggers.pending),
          ...Object.values(entries.pending),
        ]}
        lastTick={
          isFallbackMode
            ? mqFetchedAtRef.current
            : marketData.get(
                singleLeg
                  ? singleLeg.exchange + ':' + singleLeg.symbol
                  : underlyingExch + ':' + underlyingSym
              )?.lastUpdate
        }
        feed={isFallbackMode ? 'REST' : isAuthenticated ? 'WS' : 'Offline'}
        orderMs={lastLatencyMs}
        slip={slip}
        trades={scopedTrades}
      />
      {/* Compact Bottom Execution Toolbar */}
      <footer className="shrink-0 border-t border-[#2D3137] bg-[#181C22] px-3 py-1.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="rounded border border-slate-600 px-2 py-1 text-xs"
            aria-pressed={focused}
            onClick={() => setFocused((v) => !v)}
          >
            {focused ? 'Show controls' : 'Focus'}
          </button>
          {!focused && optionsMode && (
            <label className="hidden items-center gap-1 text-xs md:flex">
              Spot {centerWidth}%
              <input
                className="w-16"
                type="range"
                min={26}
                max={60}
                step={2}
                value={centerWidth}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  setCenterWidth(n)
                  try {
                    localStorage.setItem('scalping.centerWidth', String(n))
                  } catch {
                    /* storage disabled */
                  }
                }}
              />
            </label>
          )}
        </div>
        {/* Left: Lots Stepper + MTM */}
        <div className="flex items-center gap-3">
          {segment === 'EQUITY' ? (
            <div className="flex items-center gap-1 rounded border border-[#2D3137] bg-[#10141A] px-2 py-1">
              <span className="font-mono text-[10px] text-[#86948A]">QTY</span>
              <button
                type="button"
                onClick={() => setEquityShares((q) => Math.max(1, q - 1))}
                className="h-6 w-6 rounded bg-[#262A31] font-mono text-xs hover:bg-[#353940]"
              >
                −
              </button>
              <Input
                type="number"
                min={1}
                value={equityShares}
                onChange={(e) => setEquityShares(Math.max(1, Number(e.target.value) || 1))}
                className="h-6 w-16 border-[#2D3137] bg-[#181C22] px-1 text-center font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setEquityShares((q) => q + 1)}
                className="h-6 w-6 rounded bg-[#262A31] font-mono text-xs hover:bg-[#353940]"
              >
                +
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 rounded border border-[#2D3137] bg-[#10141A] px-2 py-1">
              <span className="font-mono text-[10px] font-semibold text-[#86948A]">LOTS</span>
              <button
                type="button"
                onClick={() => setLots((n) => Math.max(1, n - 1))}
                aria-label="Decrease lots"
                className="h-6 w-6 rounded bg-[#262A31] font-mono text-xs text-[#DFE2EB] hover:bg-[#353940]"
              >
                −
              </button>
              <span className="min-w-[68px] text-center font-mono text-xs font-semibold tabular-nums text-[#DFE2EB]">
                {lots}L (
                {isSingle
                  ? singleLeg?.lotsize
                    ? lots * singleLeg.lotsize
                    : '—'
                  : ceLeg?.lotsize || peLeg?.lotsize
                    ? lots * (ceLeg?.lotsize || peLeg?.lotsize || 0)
                    : '—'}
                )
              </span>
              <button
                type="button"
                onClick={() => setLots((n) => Math.min(MAX_LOTS, n + 1))}
                aria-label="Increase lots"
                className="h-6 w-6 rounded bg-[#262A31] font-mono text-xs text-[#DFE2EB] hover:bg-[#353940]"
              >
                +
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 border-l border-[#2D3137] pl-3 font-mono">
            <span className="text-[10px] font-semibold text-[#86948A]">MTM</span>
            <span
              className={`text-sm font-bold tabular-nums ${
                mtm >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
              }`}
            >
              {mtm >= 0 ? '+' : ''}
              {formatInr(mtm)}
            </span>
            {netQty !== 0 && (
              <span className="text-[11px] text-[#86948A]">
                ({netQty > 0 ? `+${netQty}` : netQty})
              </span>
            )}
          </div>
        </div>

        {/* Center: Call & Put Execution Buttons with Live Cost Below */}
        {isSingle ? (
          <div className="flex items-start gap-3">
            <div className="flex flex-col items-center gap-0.5">
              <Button
                type="button"
                disabled={
                  !singleLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${singleLeg.exchange}:${singleLeg.symbol}:BUY`)
                }
                onClick={() => submitOrder(singleLeg, 'BUY')}
                className="h-8 rounded bg-[#10B981] px-5 text-xs font-bold text-[#002113] hover:bg-[#4EDEA3] disabled:opacity-60"
              >
                ↑ Buy {singleLeg?.symbol ?? ''}
              </Button>
              <CostEstimate
                symbol={singleLeg?.symbol}
                exchange={singleLeg?.exchange}
                qty={singleQty}
                switchKey={`${underlying}:${singleLeg?.symbol ?? ''}`}
                showQty
                decimals={2}
              />
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <Button
                type="button"
                disabled={
                  !singleLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${singleLeg.exchange}:${singleLeg.symbol}:SELL`)
                }
                onClick={() => submitOrder(singleLeg, 'SELL')}
                className="h-8 rounded bg-[#93000A] px-5 text-xs font-bold text-[#FFDAD6] hover:bg-[#EF4444] disabled:opacity-60"
              >
                ↓ Sell {singleLeg?.symbol ?? ''}
              </Button>
              <span className="font-mono text-[11px] text-[#86948A] tabular-nums">
                Qty {singleQty}
              </span>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            <div className="flex flex-col items-center gap-0.5">
              <Button
                type="button"
                disabled={
                  !armed ||
                  !ceLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${ceLeg.exchange}:${ceLeg.symbol}:BUY`)
                }
                onClick={() => submitOrder(ceLeg, 'BUY')}
                className="h-8 rounded bg-[#10B981] px-5 text-xs font-bold text-[#002113] hover:bg-[#4EDEA3] disabled:opacity-60"
              >
                ↑ Buy Call ({ceStrike || '—'} CE)
              </Button>
              <QuoteDetails tick={ceTick} quantity={ceLotsQty} cfg={predefConfig} />
              <CostEstimate
                symbol={ceLeg?.symbol}
                exchange={ceLeg?.exchange}
                qty={ceLotsQty}
                switchKey={`${underlying}:${ceStrike}:${expiry}`}
                showQty
                decimals={2}
              />
            </div>

            <div className="flex flex-col items-center gap-0.5">
              <Button
                type="button"
                disabled={
                  !armed ||
                  !peLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${peLeg.exchange}:${peLeg.symbol}:BUY`)
                }
                onClick={() => submitOrder(peLeg, 'BUY')}
                className="h-8 rounded border border-[#418af4] bg-[#17479b] px-5 text-xs font-bold text-[#e6f2ff] hover:bg-[#418af4] hover:text-white disabled:opacity-60"
              >
                → Buy Put ({peStrike || '—'} PE)
              </Button>
              <QuoteDetails tick={peTick} quantity={peLotsQty} cfg={predefConfig} />
              <CostEstimate
                symbol={peLeg?.symbol}
                exchange={peLeg?.exchange}
                qty={peLotsQty}
                switchKey={`${underlying}:${peStrike}:${expiry}`}
                showQty
                decimals={2}
              />
            </div>
          </div>
        )}

        {/* Right: Keyboard Hint, Sound Toggle, Positions Drawer & Exit All */}
        <div className="flex items-center gap-2">
          <span className="hidden font-mono text-[10px] text-[#86948A] xl:inline">
            {!isSingle ? '↑/↓ CE · →/← PE · ' : ''}P Pos · C Cap · F7 Cancel broker orders
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggleSound}
            title={soundEnabled ? 'Mute sound & haptics' : 'Enable sound & haptics'}
            aria-label={soundEnabled ? 'Mute sound & haptics' : 'Enable sound & haptics'}
            className="h-8 w-8 border-[#2D3137] bg-[#1C2026] p-0 text-[#DFE2EB] hover:bg-[#262A31]"
          >
            {soundEnabled ? (
              <Volume2 className="h-3.5 w-3.5 text-[#4EDEA3]" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-[#86948A]" />
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setDrawerOpen((v) => !v)}
            className="h-8 gap-1.5 border-[#2D3137] bg-[#262A31] px-3 text-xs font-semibold text-[#DFE2EB] hover:bg-[#353940]"
          >
            <ListChecks className="h-3.5 w-3.5 text-[#4EDEA3]" />
            Positions ({openPositionsCount})
          </Button>

          <Button
            type="button"
            disabled={closingAll}
            onClick={doCloseAll}
            title="Square off all open scalping positions (F6 / Gamepad Y)"
            className="h-8 border border-[#EF4444]/60 bg-[#410002] px-4 text-xs font-bold text-[#FFB4AB] hover:bg-[#EF4444] hover:text-white disabled:opacity-50"
          >
            {closingAll ? 'Exiting...' : 'Exit scalper · F6'}
          </Button>
        </div>
      </footer>

      <PositionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
        positionRows={positionRows}
        orders={scopedOrders}
        trades={scopedTrades}
        mtm={mtm}
        closingKeys={closingKeys}
        closingAll={closingAll}
        brokerName={brokerName}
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
        bindings={bindings}
        onOpenGamepadConfig={() => setControllerDialogOpen(true)}
      />

      <GamepadConfigDialog
        open={controllerDialogOpen}
        onOpenChange={setControllerDialogOpen}
        connected={gamepad.connected}
        controllerName={gamepad.controllerName}
        lastButtonIndex={gamepad.lastButtonIndex}
        controllerArmed={controllerArmed}
        onControllerArmedChange={setControllerArmed}
        bindings={bindings}
        onUpdateBinding={(btnIdx, action) => setBindings((prev) => ({ ...prev, [btnIdx]: action }))}
        onRemoveBinding={(btnIdx) =>
          setBindings((prev) => {
            const next = { ...prev }
            delete next[btnIdx]
            return next
          })
        }
        onResetDefaults={() => {
          setBindings({ ...DEFAULT_GAMEPAD_BINDINGS })
          showToast.success('Controller reset to L1/R1 defaults')
        }}
        capturingAction={capturingAction}
        onCapturingActionChange={setCapturingAction}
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
          setArmedEntryPick(opts)
          showToast.info(`Tap Index chart to drop BUY ATM ${opts.optionType}`, 'orders')
        }}
      />
    </div>
  )
}
