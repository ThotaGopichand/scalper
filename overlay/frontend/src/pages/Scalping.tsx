import { useReferenceFuture } from '@/components/scalping/ReferenceFuture'
import { PaneGrip } from '@/components/scalping/PaneGrip'
import { StrikeBook, TradeGuard, TicketCost } from '@/components/scalping/Focus'
import { sandboxExpired, expiredMessage } from '@/lib/scalpingExpiry'
import { useScalpingBookRefresh } from '@/hooks/useScalpingBookRefresh'
import { Desk, DesktopTools, useDesk } from '@/components/scalping/Desk'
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
import { GamepadConfigDialog } from '@/components/scalping/GamepadConfigDialog'
import { IndexTriggerDialog } from '@/components/scalping/IndexTriggerDialog'
import { NetMtmBadge } from '@/components/scalping/NetMtmBadge'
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
import { OiLens, useOiLens } from '@/components/scalping/OiLens'
import { useOrderEventRefresh } from '@/hooks/useOrderEventRefresh'
import { useScalpingRiskGuard } from '@/hooks/useScalpingRiskGuard'
import { findLegSL, type SLState, slKey, useTrailingSL } from '@/hooks/useTrailingSL'
import type { ScalpDrawTool } from '@/lib/scalpingDrawings'
import {
  cycleInstrumentSlot,
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadActionId,
  type GamepadBindings,
  getGamepadActionMeta,
  isActionAllowedWhenMuted,
  loadControllerArmed,
  loadGamepadBindings,
  saveControllerArmed,
  saveGamepadBindings,
} from '@/lib/scalpingGamepad'
import { isBookTimestampToday } from '@/lib/scalpingBooks'
import {
  type BrokerageRate,
  loadBrokerageRate,
  subscribeBrokerageRate,
} from '@/lib/scalpingCharges'
import { buildScalpingDisplayMtm } from '@/lib/scalpingMtm'
import { priceDecimals } from '@/lib/scalpingPrice'
import { buildPositionRows } from '@/lib/scalpingRows'
import { accountPositions, buildScalpingScopeKeySet, isInScalpingScope } from '@/lib/scalpingScope'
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
const ARMED_STORAGE_KEY = 'scalping.armed'
const CHART_TF_STORAGE_KEY = 'scalping.chartTf'
const INDEX_LEVELS_STORAGE_KEY = 'oa-scalp-index-levels'
const OI_PROFILE_STORAGE_KEY = 'oa-scalp-oi-profile'
const CHART_TIMEFRAMES = ['1m', '3m', '5m', '15m'] as const

type ScalpingExchange = 'NSE' | 'BSE' | 'NFO' | 'BFO' | 'MCX' | 'CDS'
const EXCHANGES: ScalpingExchange[] = ['NSE', 'BSE', 'NFO', 'BFO', 'MCX', 'CDS']

const DEFAULT_UNDERLYING: Record<string, string> = {
  NFO: 'NIFTY',
  BFO: 'SENSEX',
  MCX: 'CRUDEOIL',
  CDS: 'USDINR',
}

const isEquityExchange = (e: ScalpingExchange) => e === 'NSE' || e === 'BSE'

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

function loadArmed(): boolean {
  try {
    return localStorage.getItem(ARMED_STORAGE_KEY) === '1'
  } catch {
    return false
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
  const [brokerageRate, setBrokerageRate] = useState<BrokerageRate>(() =>
    loadBrokerageRate(brokerName)
  )

  useEffect(() => {
    setBrokerageRate(loadBrokerageRate(brokerName))
    return subscribeBrokerageRate(brokerName, setBrokerageRate)
  }, [brokerName])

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

  const [armed, setArmed] = useState<boolean>(loadArmed)
  const [lots, setLots] = useState(1)
  const [product, setProduct] = useState<ScalpingProduct>('NRML')
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null)
  const [chartTf, setChartTf] = useState<string>(loadChartTf)
  const [alignNonce, setAlignNonce] = useState(0)
  const [chainOpen, setChainOpen] = useState(false)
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
  const [controllerArmed, setControllerArmed] = useState<boolean>(loadControllerArmed)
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
    saveControllerArmed(controllerArmed)
  }, [controllerArmed])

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
    const nextExpiry = expiries.find((date) => !sandboxExpired(appMode, exchange, date))
    setExpiry(nextExpiry ?? expiries[0])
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

  const {
    data: posResp,
    dataUpdatedAt: posUpdatedAt,
    isSuccess: posLoaded,
  } = useQuery({
    queryKey: ['scalping', 'positions', appMode],
    refetchInterval: drawerOpen ? false : 20_000,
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
    refetchInterval: drawerOpen ? false : 20_000,
    queryFn: () => scalpingApi.getTracked(),
    refetchOnWindowFocus: true,
  })

  const positions = useMemo(() => posResp?.data ?? [], [posResp])
  const orders = useMemo(() => ordResp?.data?.orders ?? [], [ordResp])
  const trades = useMemo(() => trdResp?.data ?? [], [trdResp])
  const trackedScope = useMemo(
    () => buildScalpingScopeKeySet(trackedResp?.data ?? []),
    [trackedResp]
  )
  const trackedKeys = trackedScope.keys
  const account = useMemo(
    () =>
      accountPositions(
        positions,
        trackedKeys,
        posLoaded &&
          trackedLoaded &&
          posResp?.status === 'success' &&
          Array.isArray(posResp.data) &&
          trackedResp?.status === 'success' &&
          Array.isArray(trackedResp.data) &&
          !trackedScope.hasMalformedRow &&
          !trackedScope.hasUnknownExchange
      ),
    [positions, trackedKeys, posLoaded, trackedLoaded, posResp, trackedResp, trackedScope]
  )

  const scopedOrders = useMemo(
    () =>
      orders.filter((o) => isBookTimestampToday(o.timestamp) && isInScalpingScope(o, trackedKeys)),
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
      queryClient.invalidateQueries({ queryKey: ['scalping', 'funds'] })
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

  const afterOrder = useScalpingBookRefresh(refreshBooks, drawerOpen, appMode)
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
    if (chainOpen)
      for (const r of chain) {
        if (r.ce?.symbol) add(r.ce.symbol, foExchange)
        if (r.pe?.symbol) add(r.pe.symbol, foExchange)
      }
    if (singleLeg) add(singleLeg.symbol, singleLeg.exchange)
    for (const p of positions) {
      if (Number(p.quantity) !== 0) add(p.symbol, p.exchange)
    }
    return list
  }, [
    optionsMode,
    underlyingSym,
    underlyingExch,
    ceLeg,
    peLeg,
    singleLeg,
    positions,
    chainOpen,
    chain,
    foExchange,
  ])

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

  const oiLens = useOiLens(
    underlying,
    foExchange,
    expiry,
    underlyingTick?.ltp,
    Math.max(
      marketData.get(underlyingExch + ':' + underlyingSym)?.lastUpdate || 0,
      mqFetchedAtRef.current
    ),
    optionsMode
  )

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
  const {
    syncStatus,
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
  const [maximizedPane, setMaximizedPane] = useState<'CE' | 'INDEX' | 'PE' | 'SINGLE' | null>(null)
  const [drawTool, setDrawTool] = useState<ScalpDrawTool>(null)
  const [armedEntryPick, setArmedEntryPick] = useState<{
    optionType: OptionType
    slPts: number
    tpPts: number
  } | null>(null)
  const singleDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const reference = useReferenceFuture(
    underlying === 'NIFTY' &&
      underlyingSym === 'NIFTY' &&
      underlyingExch === 'NSE_INDEX' &&
      foExchange === 'NFO',
    !!armedEntryPick || (maximizedPane === 'INDEX' && !!drawTool)
  )
  const ceDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const indexDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)
  const peDrawApiRef = useRef<{ undo: () => void; clearAll: () => void } | null>(null)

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
    [positions, trades, trackedKeys, trackedScope, slMap, liveLtp, brokerageRate, sourcesReady]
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
    (
      leg: SelectedLeg | null,
      pos: ScalpingPositionRow | undefined,
      existing: SLState | undefined,
      patch: { sl?: number; target?: number }
    ) => {
      if (!leg || !pos || pos.netQty === 0) return
      const ltp = liveLtpRef.current(leg.symbol, leg.exchange)
      const next = buildUpdatedSLFromDrag({ leg, pos, existing, patch, ltp })
      setSL(next)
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
    (existing: SLState | undefined, which: 'sl' | 'target') => {
      if (!existing) return
      const result = clearLevelFromSL(existing, which)
      if (result.action === 'delete') {
        clearSL(existing.symbol, existing.exchange, existing.product)
      } else {
        setSL(result.next)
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

  const lastEntrySideRef = useRef<OptionType>('CE')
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

  const entryState = {
    armed,
    lots,
    product,
    ceLeg,
    peLeg,
    singleLeg,
    appMode,
    expiry,
    segment,
    equityShares,
  }
  const stateRef = useRef(entryState)
  useInsertionEffect(() => {
    stateRef.current = entryState
  })

  const desk = useDesk({
    armed,
    strikes: chain.map((x) => Number(x.strike)).filter((n) => n > 0),
    chooseStrikes: (str) => {
      setPeStrike(str)
      setCeStrike(str)
    },
    funds: fundsQuery.data?.availablecash,
    ceStrike,
    peStrike,
    spotTime:
      marketData.get(underlyingExch + ':' + underlyingSym)?.lastUpdate || mqFetchedAtRef.current,
    ceTick,
    peTick,
    syncStatus,
    niftyReady: exchange === 'NFO' && underlying === 'NIFTY' && optionsMode,
    mobile: false,
    appMode,
    brokerName,
    displayMtm,
    brokerageRate,
    sourcesReady,
    underlying,
    expiry,
    spot: underlyingTick?.ltp,
    positions: openPositionRows,
    triggers: activeSpotTriggerItems,
    feed: isFallbackMode
      ? 'Polling'
      : isAuthenticated
        ? 'Live'
        : isConnected
          ? 'Connecting'
          : 'Offline',
    riskGuard,
    chartTheme,
    setChartTheme,
    chartTf,
    setChartTf,
    lots,
    setLots,
    ce: ceLeg?.symbol,
    pe: peLeg?.symbol,
    cePrice: ceTick?.ltp,
    pePrice: peTick?.ltp,
    ceSize: ceLeg?.lotsize,
    peSize: peLeg?.lotsize,
    books: () => setDrawerOpen(true),
    shield: () => setIndexTriggerOpen(true),
  })
  const submitOrder = useCallback(
    async (leg: SelectedLeg | null, action: ScalpingAction): Promise<boolean> => {
      if (riskLocked) {
        triggerScalpCue('error')
        showToast.error(
          `Account locked for today: ${riskLockReason || 'Daily risk limit reached'}`,
          'orders'
        )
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
      if (action === 'BUY' && leg.exchange === 'NFO' && /(CE|PE)$/.test(leg.symbol)) {
        if (sandboxExpired(s.appMode, leg.exchange, s.expiry)) {
          showToast.error(expiredMessage, 'orders')
          return false
        }
        const reason = desk.validate.current(leg.symbol, leg.lotsize)
        if (reason) {
          showToast.error(reason, 'orders')
          return false
        }
      }
      const orderPendingKey = `${leg.exchange}:${leg.symbol}:${action}`
      if (
        orderPendingRef.current.has(orderPendingKey) ||
        closingKeysRef.current.has(leg.exchange + ':' + leg.symbol + ':' + s.product) ||
        closingAllRef.current
      ) {
        showToast.info('Order in progress. Check Orders before retrying.', 'orders')
        return false
      }
      const now = Date.now()
      if (now - lastFireRef.current < ORDER_COOLDOWN_MS) {
        showToast.info('Rapid repeat ignored. Check Orders.', 'orders')
        return false
      }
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
          afterOrder()
          triggerScalpCue('entry')
          if (leg.optionType) lastEntrySideRef.current = leg.optionType
          attachPredefinedSL(leg, action, quantity, s.product)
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
        if (err.response?.status === 403) {
          void refreshRiskGuard()
        }
        const handledGlobally = s.appMode === 'analyzer' && !!err.response
        if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
        return false
      } finally {
        orderPendingRef.current.delete(orderPendingKey)
        setPendingOrderKeys(new Set(orderPendingRef.current))
      }
    },
    [afterOrder, attachPredefinedSL, refreshRiskGuard, riskLocked, riskLockReason]
  )

  // Follow accepted desktop buys in the current split, even if replies arrive out of order.
  const splitView = useRef({ desk, maximizedPane })
  useInsertionEffect(() => {
    splitView.current = { desk, maximizedPane }
  })
  const buySequence = useRef(0)
  const lastAcceptedBuy = useRef(0)
  const buyOption = useCallback(
    async (leg: SelectedLeg | null) => {
      const id = ++buySequence.current
      const startedInSplit = splitView.current.desk.order.length === 2
      if (!(await submitOrder(leg, 'BUY')) || !leg?.optionType || id < lastAcceptedBuy.current)
        return
      lastAcceptedBuy.current = id
      const current = splitView.current
      const selected = leg.optionType === 'CE' ? stateRef.current.ceLeg : stateRef.current.peLeg
      if (!startedInSplit || current.desk.order.length !== 2 || selected?.symbol !== leg.symbol)
        return
      current.desk.showOption(leg.optionType)
      if (current.maximizedPane === 'CE' || current.maximizedPane === 'PE') {
        setMaximizedPane(leg.optionType)
      }
    },
    [submitOrder]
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
          showToast.error(res.message ?? 'Close failed', 'orders')
          refreshBooks()
          return false
        }
        if ((res as { already_closed?: boolean }).already_closed) {
          showToast.info(res.message || 'Exit already processed. Check Positions.', 'orders')
          refreshBooks()
          return false
        }
        triggerScalpCue('exit')
        clearSL(row.symbol, row.exchange, row.product)
        clearTriggersForLeg(row.symbol, row.exchange, row.product)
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
    [refreshBooks, clearSL, clearTriggersForLeg]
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
        const handledGlobally = appMode === 'analyzer' && !!(e as { response?: unknown }).response
        if (!handledGlobally) showToast.error(apiErrorMessage(e), 'orders')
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

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev
      saveScalpFeedbackEnabled(next)
      return next
    })
  }, [])

  const closeSideLegs = useCallback(
    async (side: OptionType) => {
      if (posResp?.status !== 'success' || trackedResp?.status !== 'success') {
        refreshBooks()
        showToast.warning('Refreshing positions. Verify the open legs before retrying.', 'orders')
        return
      }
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
      const results = await Promise.all(
        openSide.map((row) => {
          if (orderPendingRef.current.has(row.exchange + ':' + row.symbol + ':BUY')) return false
          return doCloseRow(row)
        })
      )
      const sent = results.filter(Boolean).length
      if (sent === openSide.length) {
        showToast.info(`${side} exit requests accepted: ${sent}. Verify fills in Orders.`, 'orders')
      } else {
        refreshBooks()
        showToast.warning(
          `${side}: ${sent} of ${openSide.length} new exits accepted. Check Orders for pending or failed exits.`,
          'orders'
        )
      }
    },
    [positionRows, doCloseRow, posResp, trackedResp, refreshBooks]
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

  function showPositionChart(side: 'CE' | 'PE', strike: string) {
    if (side === 'PE') setPeStrike(strike)
    else setCeStrike(strike)
    setChainOpen(false)
    if (desk.layout === 'Index') desk.setLayout(side === 'CE' ? 'Call' : 'Put')
    else desk.showOption(side)
  }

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

  // Unlike entry, side exits never depend on the displayed contract or lot selector.
  const exitOption = useCallback(
    (side: OptionType) => {
      if (!stateRef.current.armed) {
        showToast.warning('One-Click is disarmed. Use Positions to exit.', 'orders')
        return
      }
      void closeSideLegs(side)
    },
    [closeSideLegs]
  )

  // Global keyboard shortcuts (arrows + F6/F7 + P/O/T/C/chart hotkeys)
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.repeat || document.querySelector('[data-desk-modal]') || e.ctrlKey || e.metaKey) return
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
      const t = e.target as HTMLElement | null
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable ||
          t.getAttribute('role') === 'combobox')
      ) {
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return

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
          void buyOption(s.ceLeg)
          break
        case 'ArrowDown':
          e.preventDefault()
          exitOption('CE')
          break
        case 'ArrowRight':
          e.preventDefault()
          void buyOption(s.peLeg)
          break
        case 'ArrowLeft':
          e.preventDefault()
          exitOption('PE')
          break
        default:
          break
      }
    },
    [
      submitOrder,
      buyOption,
      exitOption,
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
      if (document.querySelector('[data-desk-modal]')) return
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

  const spotUp = (underlyingTick?.change_percent ?? underlyingTick?.change ?? 0) >= 0
  const spotDec = priceDecimals(underlyingExch)
  const ceDec = priceDecimals(ceLeg?.exchange ?? foExchange)
  const peDec = priceDecimals(peLeg?.exchange ?? foExchange)
  const predefActive = predefSlOn || predefTgtOn

  const indexSlot = desk.order.indexOf('INDEX')
  const indexEdge =
    indexSlot === 0 ? centerWidth : indexSlot === 2 ? 100 - centerWidth : (100 - centerWidth) / 2
  const guardActions: import('@/components/scalping/PositionDrawer').GuardActions = {
    closingKeys,
    closingAll,
    lotSizeForRow,
    onCloseHalf: doCloseHalf,
    onCloseRow: doCloseRow,
    onBreakevenSL: doBreakevenSL,
    onEditSL: (r) =>
      setSlDialogTarget({
        symbol: r.symbol,
        exchange: r.exchange,
        product: r.product,
        optionType: r.symbol.toUpperCase().endsWith('PE') ? 'PE' : 'CE',
      }),
  }
  return (
    <div
      data-terminal="desktop"
      data-skin={chartTheme}
      data-layout={maximizedPane ? 'All' : desk.layout}
      style={desk.style}
      className="flex h-screen w-full flex-col overflow-hidden bg-[#10141A] text-[#DFE2EB] select-none"
    >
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
            className="inline-flex h-7 items-center gap-1 rounded bg-[#222730] px-2 text-xs text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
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
              {isFallbackMode ? 'REST' : isAuthenticated ? 'LIVE' : 'OFF'}
            </span>
          </div>

          {desk.nifty && desk.p.niftyReady ? (
            <strong>NIFTY 50</strong>
          ) : (
            <>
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
            </>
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

          <div className="inline-flex items-center rounded bg-[#10141A] p-0.5">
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
              className="h-7 rounded bg-[#222730] px-2 font-mono text-[11px] font-semibold text-[#86948A] transition-colors hover:bg-[#2E3440] hover:text-[#4EDEA3]"
            >
              Align
            </button>
          )}

          {!isSingle && (
            <button className="focus-chain" onClick={() => setChainOpen(true)}>
              Chain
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
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium ${
                  predefActive
                    ? 'bg-[#3C4A42] text-[#4EDEA3]'
                    : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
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
            className={`inline-flex h-7 items-center gap-1.5 rounded px-2 font-mono text-[11px] font-semibold ${
              gamepad.connected
                ? controllerArmed
                  ? 'bg-[#003824] text-[#4EDEA3]'
                  : 'bg-[#2A1700] text-[#FFB95F]'
                : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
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
            className="inline-flex h-7 items-center gap-1 rounded bg-[#222730] px-2 font-mono text-[11px] font-semibold text-[#86948A] transition-colors hover:bg-[#2E3440] hover:text-[#DFE2EB]"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#4EDEA3]" />
            <span className="hidden lg:inline">Rules</span>
          </button>

          {lastLatencyMs != null && (
            <span className="hidden font-mono text-[11px] text-[#86948A] xl:inline">
              {lastLatencyMs}ms
            </span>
          )}

          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
              appMode === 'analyzer' ? 'bg-[#2A1700] text-[#FFB95F]' : 'bg-[#93000A] text-[#FFDAD6]'
            }`}
          >
            {appMode === 'analyzer' ? 'Sandbox' : 'Live'}
          </span>

          <label className="flex cursor-pointer items-center gap-1.5 rounded bg-[#222730] px-2 py-0.5">
            <Switch checked={armed} onCheckedChange={setArmed} />
            <span
              className={`font-mono text-[11px] font-bold ${
                armed ? 'text-[#EF4444]' : 'text-[#86948A]'
              }`}
            >
              {armed ? 'ARMED' : 'SAFE'}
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

      <Desk desk={desk} />
      {chainOpen && (
        <StrikeBook
          chain={chain}
          underlying={underlying}
          expiry={expiry}
          foExchange={foExchange}
          atm={chainResp?.atm_strike}
          ce={ceStrike}
          pe={peStrike}
          getTick={getTick}
          close={() => setChainOpen(false)}
          choose={(side, strike) => {
            if (side === 'PE') setPeStrike(strike)
            else setCeStrike(strike)
            desk.showOption(side)
            if (maximizedPane === 'CE' || maximizedPane === 'PE') setMaximizedPane(side)
            else if (maximizedPane === 'INDEX' && desk.order.length === 2) setMaximizedPane(null)
            setChainOpen(false)
          }}
        />
      )}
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
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          (singleEffectiveSL ?? singleSL)
                            ? 'bg-[#93000A]/70 text-[#FFB4AB]'
                            : 'bg-[#222730] text-[#DFE2EB] hover:bg-[#2E3440]'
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
                      className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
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
              className="dx-panes relative grid h-full grid-cols-1 gap-1.5 md:grid-cols-[var(--scalp-panes)]"
              style={
                {
                  '--scalp-panes': desk.order
                    .map((p) => (p === 'INDEX' ? centerWidth + '%' : 'minmax(0,1fr)'))
                    .join(' '),
                } as React.CSSProperties
              }
            >
              {/* CALL (CE) */}
              <section
                data-pane="CE"
                style={{ order: desk.order.indexOf('CE') }}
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
                      {' '}
                      {!maximizedPane && <PaneGrip pane="CE" order={desk.order} swap={desk.swap} />}
                      <span className="rounded bg-[#003824] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#4EDEA3]">
                        CE
                      </span>
                      <button
                        type="button"
                        onClick={() => stepStrike('CE', -1)}
                        disabled={chain.length === 0}
                        aria-label="Previous Call strike"
                        className="inline-flex h-6 w-5 items-center justify-center rounded bg-[#222730] font-mono text-xs text-[#DFE2EB] hover:bg-[#2E3440] disabled:opacity-40"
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
                        className="inline-flex h-6 w-5 items-center justify-center rounded bg-[#222730] font-mono text-xs text-[#DFE2EB] hover:bg-[#2E3440] disabled:opacity-40"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => snapToAtm('CE')}
                        disabled={chainResp?.atm_strike == null}
                        title="Snap Call to ATM"
                        className="h-6 rounded bg-[#222730] px-1.5 font-mono text-[10px] font-semibold text-[#86948A] hover:bg-[#2E3440] hover:text-[#4EDEA3]"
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
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            (ceEffectiveSL ?? ceSL)
                              ? 'bg-[#93000A]/70 text-[#FFB4AB]'
                              : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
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
                        className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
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
                    showVwap={desk.vwap}
                    netBreakEven={desk.be(ceLeg?.symbol)}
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

              {desk.layout === 'All' && !maximizedPane && (
                <div
                  className="dx-resize"
                  role="separator"
                  aria-label="Resize index pane"
                  style={{ left: indexEdge + '%' }}
                  onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                    const box = e.currentTarget.parentElement!.getBoundingClientRect()
                    const at = (100 * (e.clientX - box.left)) / box.width
                    const width = Math.round(
                      Math.max(
                        26,
                        Math.min(
                          60,
                          indexSlot === 0 ? at : indexSlot === 2 ? 100 - at : 100 - 2 * at
                        )
                      )
                    )
                    setCenterWidth(width)
                    try {
                      localStorage.setItem('scalping.centerWidth', String(width))
                    } catch {}
                  }}
                />
              )}
              {/* INDEX */}
              <section
                data-pane="INDEX"
                style={{ order: desk.order.indexOf('INDEX') }}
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
                      {' '}
                      {!maximizedPane && (
                        <PaneGrip pane="INDEX" order={desk.order} swap={desk.swap} />
                      )}
                      <button
                        type="button"
                        onClick={() => selectInstrumentSlot(-1)}
                        title="Previous Instrument Slot (D-Pad Left)"
                        className="inline-flex h-6 w-5 items-center justify-center rounded bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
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
                        className="inline-flex h-6 w-5 items-center justify-center rounded bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono text-[10px] text-[#86948A]">
                        {reference.symbol ? 'FUT' : underlyingExch} · {chartTf}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() => setSpotEntryOpen(true)}
                        disabled={!underlyingSym || !expiry || riskLocked}
                        title="Set server-side Spot Auto-Entry line (Buy ATM CE / PE)"
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                          activeSpotEntries.length > 0
                            ? 'bg-[#0C4A6E] text-[#7DD3FC] hover:bg-[#0E5A86]'
                            : 'bg-[#222730] text-[#38BDF8] hover:bg-[#2E3440]'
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
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                          activeSpotTriggerItems.length > 0
                            ? 'bg-[#003824] text-[#4EDEA3] hover:bg-[#004D32]'
                            : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
                        }`}
                      >
                        {activeSpotTriggerItems.length > 0
                          ? `Spot (${activeSpotTriggerItems.length})`
                          : 'Spot SL/TP'}
                      </button>
                      {!reference.symbol && (
                        <>
                          <button
                            type="button"
                            aria-pressed={showIndexLevels}
                            onClick={() => setShowIndexLevels((v) => !v)}
                            title="Toggle 00/50 scale markers & daily +/-50/+/-100 point lines"
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                              showIndexLevels
                                ? 'bg-[#2C3A4E] text-[#E2E8F0]'
                                : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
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
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                showOiProfile
                                  ? 'bg-[#0C2D48] text-[#7DD3FC]'
                                  : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
                              }`}
                            >
                              OI
                            </button>
                          )}
                        </>
                      )}
                      <span className="text-xs font-bold text-[#DFE2EB]">
                        {reference.symbol && 'Spot '}
                        {underlyingTick?.ltp != null ? underlyingTick.ltp.toFixed(spotDec) : '—'}
                      </span>
                      {!reference.symbol && underlyingTick?.change_percent != null && (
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
                        className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
                <div className="relative flex-1 min-h-0">
                  {maximizedPane === 'INDEX' && reference.symbol && (
                    <button
                      type="button"
                      className="absolute top-2 right-3 z-20 rounded bg-[#1d3548] p-2 text-xs text-white"
                      onClick={() => setMaximizedPane(null)}
                    >
                      Restore chart
                    </button>
                  )}
                  {maximizedPane === 'INDEX' && !reference.symbol && (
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
                  {reference.button}
                  {reference.symbol ? (
                    <>
                      <ScalpChart
                        key={reference.symbol}
                        symbol={reference.symbol}
                        exchange="NFO"
                        interval={chartTf}
                        title={reference.symbol}
                        showOhlc={false}
                        visibleBars={60}
                        linkGroup={chartLinkGroup}
                        alignNonce={alignNonce}
                        themeId={chartTheme}
                      />
                    </>
                  ) : (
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
                      prevClose={
                        mqMap.get(`${underlyingExch}:${underlyingSym}`)?.prev_close ?? null
                      }
                      showOiProfile={showOiProfile}
                      oiProfile={oiLens.profile}
                      onInvalidLevel={(msg) => showToast.error(msg, 'orders')}
                    />
                  )}
                </div>
              </section>

              {/* PUT (PE) */}
              <section
                data-pane="PE"
                style={{ order: desk.order.indexOf('PE') }}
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
                      {' '}
                      {!maximizedPane && <PaneGrip pane="PE" order={desk.order} swap={desk.swap} />}
                      <span className="rounded bg-[#17479B] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#E6F2FF]">
                        PE
                      </span>
                      <button
                        type="button"
                        onClick={() => stepStrike('PE', -1)}
                        disabled={chain.length === 0}
                        aria-label="Previous Put strike"
                        className="inline-flex h-6 w-5 items-center justify-center rounded bg-[#222730] font-mono text-xs text-[#DFE2EB] hover:bg-[#2E3440] disabled:opacity-40"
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
                        className="inline-flex h-6 w-5 items-center justify-center rounded bg-[#222730] font-mono text-xs text-[#DFE2EB] hover:bg-[#2E3440] disabled:opacity-40"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => snapToAtm('PE')}
                        disabled={chainResp?.atm_strike == null}
                        title="Snap Put to ATM"
                        className="h-6 rounded bg-[#222730] px-1.5 font-mono text-[10px] font-semibold text-[#86948A] hover:bg-[#2E3440] hover:text-[#93C5FD]"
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
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            (peEffectiveSL ?? peSL)
                              ? 'bg-[#93000A]/70 text-[#FFB4AB]'
                              : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
                          }`}
                        >
                          {formatSLBadge(peEffectiveSL ?? peSL)}
                        </button>
                      )}
                      <span className="font-mono text-xs font-bold text-[#93C5FD] tabular-nums">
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
                        className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]"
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
                    showVwap={desk.vwap}
                    netBreakEven={desk.be(peLeg?.symbol)}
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

      {/* Compact Bottom Execution Toolbar */}
      {!maximizedPane && openPositionsCount > 0 && (
        <TradeGuard
          charts={{ chain, exchange: foExchange, interval: chartTf, choose: showPositionChart }}
          actions={guardActions}
          rows={openPositionRows}
          enabled={!!underlyingSym}
          count={activeSpotTriggerItems.length}
          shield={() => setIndexTriggerOpen(true)}
          books={desk.p.books}
        />
      )}
      <footer className="shrink-0 border-t border-[#2D3137] bg-[#181C22] px-3 py-1.5 flex flex-nowrap items-center justify-between gap-3">
        {/* Left: Focus + Spot Width + Lots Stepper + MTM */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-pressed={focused}
            onClick={() => setFocused((v) => !v)}
            title={focused ? 'Show top toolbar' : 'Focus mode: hide top toolbar for taller charts'}
            className={`h-7 rounded px-2 font-mono text-[11px] font-semibold transition-colors ${
              focused
                ? 'bg-[#3C4A42] text-[#4EDEA3]'
                : 'bg-[#222730] text-[#86948A] hover:bg-[#2E3440] hover:text-[#DFE2EB]'
            }`}
          >
            {focused ? 'Show' : 'Focus'}
          </button>
          {focused && !isSingle && (
            <button className="focus-chain" onClick={() => setChainOpen(true)}>
              Chain
            </button>
          )}
          {!focused && optionsMode && (
            <label className="hidden items-center gap-1 font-mono text-[10px] text-[#86948A] lg:flex">
              Spot {centerWidth}%
              <input
                className="w-14 accent-[#4EDEA3]"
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
          {segment === 'EQUITY' ? (
            <div className="flex items-center gap-1 rounded bg-[#10141A] px-2 py-1">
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
            <div className="flex items-center gap-1.5 rounded bg-[#10141A] px-2 py-1">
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

          <button
            type="button"
            className="dock-mtm"
            onClick={() => toggleDrawerTab('capital')}
            title="Open Capital for P&L and charges"
          >
            <NetMtmBadge
              netMtm={displayMtm.netMtm}
              partialNet={displayMtm.partialNet}
              brokerageRate={brokerageRate}
            />
          </button>
        </div>
        <div className="dock-orders">
          {isSingle ? (
            <>
              <Button
                title={singleLeg?.symbol}
                type="button"
                disabled={
                  !singleLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${singleLeg.exchange}:${singleLeg.symbol}:BUY`)
                }
                onClick={() => submitOrder(singleLeg, 'BUY')}
                className="h-8 rounded bg-[#10B981] px-5 text-xs font-bold text-[#002113] hover:bg-[#4EDEA3] disabled:opacity-60"
              >
                Buy
              </Button>
              <Button
                title={singleLeg?.symbol}
                type="button"
                disabled={
                  !singleLeg ||
                  riskLocked ||
                  pendingOrderKeys.has(`${singleLeg.exchange}:${singleLeg.symbol}:SELL`)
                }
                onClick={() => submitOrder(singleLeg, 'SELL')}
                className="h-8 rounded bg-[#93000A] px-5 text-xs font-bold text-[#FFDAD6] hover:bg-[#EF4444] disabled:opacity-60"
              >
                Sell
              </Button>
            </>
          ) : (
            <>
              <div className="dock-ticket">
                <Button
                  title={peLeg?.symbol && peLeg.symbol + ' · → Buy / ← Exit all Scalper puts'}
                  type="button"
                  disabled={
                    !peLeg ||
                    riskLocked ||
                    pendingOrderKeys.has(`${peLeg.exchange}:${peLeg.symbol}:BUY`)
                  }
                  onClick={() => void buyOption(peLeg)}
                  className="h-8 rounded bg-[#17479B] px-5 text-xs font-bold text-[#E6F2FF] hover:bg-[#2563EB] hover:text-white disabled:opacity-60"
                >
                  Buy {peStrike || '—'} PE
                </Button>
                <TicketCost
                  key={peLeg?.exchange + '/' + peLeg?.symbol}
                  exchange={peLeg?.exchange}
                  symbol={peLeg?.symbol}
                  qty={lots * (peLeg?.lotsize || 0)}
                  side="PE"
                />
              </div>
              <div className="dock-ticket">
                <Button
                  title={ceLeg?.symbol && ceLeg.symbol + ' · ↑ Buy / ↓ Exit all Scalper calls'}
                  type="button"
                  disabled={
                    !ceLeg ||
                    riskLocked ||
                    pendingOrderKeys.has(`${ceLeg.exchange}:${ceLeg.symbol}:BUY`)
                  }
                  onClick={() => void buyOption(ceLeg)}
                  className="h-8 rounded bg-[#10B981] px-5 text-xs font-bold text-[#002113] hover:bg-[#4EDEA3] disabled:opacity-60"
                >
                  Buy {ceStrike || '—'} CE
                </Button>
                <TicketCost
                  key={ceLeg?.exchange + '/' + ceLeg?.symbol}
                  exchange={ceLeg?.exchange}
                  symbol={ceLeg?.symbol}
                  qty={lots * (ceLeg?.lotsize || 0)}
                  side="CE"
                />
              </div>
            </>
          )}
        </div>
        {/* Right: Workspace, Sound Toggle, Positions Drawer & Exit All */}
        <div className="flex items-center gap-2">
          <DesktopTools desk={desk} />
          {!isSingle && ['NFO', 'BFO'].includes(foExchange) && expiry && (
            <OiLens lens={oiLens} visible={showOiProfile} toggle={setShowOiProfile} />
          )}
          <Button
            type="button"
            size="sm"
            onClick={toggleSound}
            title={soundEnabled ? 'Mute sound & haptics' : 'Enable sound & haptics'}
            aria-label={soundEnabled ? 'Mute sound & haptics' : 'Enable sound & haptics'}
            className="h-8 w-8 bg-[#222730] p-0 text-[#DFE2EB] hover:bg-[#2E3440]"
          >
            {soundEnabled ? (
              <Volume2 className="h-3.5 w-3.5 text-[#4EDEA3]" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-[#86948A]" />
            )}
          </Button>
          <Button
            type="button"
            onClick={() => toggleDrawerTab('positions')}
            className="h-8 gap-1.5 bg-[#262A31] px-3 text-xs font-semibold text-[#DFE2EB] hover:bg-[#353940]"
          >
            <ListChecks className="h-3.5 w-3.5 text-[#4EDEA3]" />
            Positions ({account.label})
          </Button>

          <Button
            type="button"
            disabled={closingAll}
            onClick={doCloseAll}
            title="Square off all open scalping positions (F6 / Gamepad Y)"
            className="h-8 bg-[#410002] px-4 text-xs font-bold text-[#FFB4AB] hover:bg-[#93000A] hover:text-white disabled:opacity-50"
          >
            {closingAll ? 'Exiting...' : 'Exit All · F6'}
          </Button>
        </div>
      </footer>

      <PositionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
        bookUnavailable={account.incomplete || displayMtm.scopeIssue === 'malformed-position'}
        outsidePositions={account.outside}
        onRefreshBooks={refreshBooks}
        positionRows={displayMtm.displayPositionRows}
        orders={scopedOrders}
        trades={displayMtm.scopedTrades}
        netMtm={displayMtm.netMtm}
        partialNet={displayMtm.partialNet}
        executionCharges={displayMtm.executionCharges}
        brokerName={brokerName}
        onBrokerageRateChange={setBrokerageRate}
        appMode={appMode}
        funds={fundsQuery.isError ? null : (fundsQuery.data ?? null)}
        fundsLoading={fundsQuery.isFetching}
        onRefreshFunds={refreshBooks}
        capitalBuyLegs={capitalBuyLegs}
        sessionStats={{ peak: desk.peak, net: desk.net, trades: desk.sessions.length }}
        {...guardActions}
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
