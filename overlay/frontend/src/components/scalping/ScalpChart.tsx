import { StudyLayer, studyScope } from '@/lib/scalpStudies'
import { StudyControls } from './StudyControls'
/**
 * ScalpChart - a self-contained live candlestick + volume chart for the
 * scalping terminal.
 *
 * Given a symbol/exchange/interval it:
 *   - loads history from /scalping/api/history (1m=1d, 5m=3d, 15m=9d lookback),
 *   - draws candles + a volume histogram with an OHLC legend,
 *   - streams the forming candle live via the shared useMarketData feed, and
 *   - reconciles completed bars to the broker's official OHLC on a staggered
 *     20-30s timer (so multiple charts never hit the API at the same instant).
 *
 * Works for any exchange (options/futures/equity/indices). Index symbols carry
 * volume 0.
 *
 * Drawn by openalgo-charts, the engine /trading uses, driven the way the other
 * read-only charts drive it (`CandleViz`): `createChart` on a host div, the
 * app's theme tokens through `buildChartTheme`, and volume on the price pane's
 * hidden overlay scale, coloured by direction as /trading colours it. The
 * engine also supplies the countdown to the candle close. The legend stays this
 * component's own DOM overlay, as /trading keeps its own: the engine's status
 * line belongs to its widget tier, which this chart does not use.
 *
 * Two things differ from /trading because this chart sits inside an order
 * entry screen:
 *   - The engine's keyboard shortcuts are off. The scalper places orders on
 *     the arrow keys from a window listener, and a chart that claimed a chord
 *     would pan or swallow a keystroke the trader meant as an order.
 *   - No trade layer, drawings or indicators. Orders are placed from the
 *     scalper's own controls, so the chart only reads.
 */

import {
  type Chart,
  compactVolume,
  createChart,
  type IPrimitive,
  type LinkGroup,
  type SeriesApi,
} from 'openalgo-charts'
import type { DrawingController } from 'openalgo-charts/draw'
import { type MutableRefObject, useEffect, useRef, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import { useMarketData } from '@/hooks/useMarketData'
import { NiftyLevelsAxisPrimitive, NiftyLevelsPrimitive } from '@/lib/niftyLevelsPrimitive'
import { type OIProfileData, OIProfilePrimitive } from '@/lib/oiProfilePrimitive'
import {
  applyScalpDrawTool,
  attachScalpDrawings,
  drawingStorageKey,
  loadStoredDrawings,
  type ScalpDrawTool,
  saveStoredDrawings,
} from '@/lib/scalpingDrawings'
import { priceDecimals } from '@/lib/scalpingPrice'
import { type SpotBias, spotTriggerMeta } from '@/lib/scalpingSL'
import { getScalpTheme, type ScalpThemeId } from '@/lib/scalpingThemes'
import { buildChartTheme, quietVolumeStyle } from '@/lib/trading/chartTheme'
import { buildChartLegend, legendHtml } from '@/lib/trading/legend'
import { volumePoint } from '@/lib/trading/volumeSettings'
import { useThemeStore } from '@/stores/themeStore'

// Matches the IST shift the backend bakes into bar times so live bars line up
// with history bars. 5h30m = 19800s, a whole multiple of 60/300/900s.
//
// The bucket model below keeps that shifted base. The engine wants real UTC
// seconds and shows them in IST itself (its default zone), so the shift comes
// off at the one place a bar is handed to the chart. Handing it shifted times
// would label every candle 5h30m late and push the countdown out by as much.
const IST_OFFSET = 19800
const INTERVAL_SEC: Record<string, number> = { '1m': 60, '3m': 180, '5m': 300, '15m': 900 }
const COMPACT_VISIBLE_BARS = 36
const COMPACT_RIGHT_PAD = 2
const DESKTOP_RIGHT_PAD = 3

/** Return YYYY-MM-DD in IST for a UTC epoch second (defaults to now). */
export function istDateStr(epochUtcSec = Math.floor(Date.now() / 1000)): string {
  return new Date((epochUtcSec + IST_OFFSET) * 1000).toISOString().slice(0, 10)
}

/** True on Mon-Fri at or after 09:16 IST (once intraday candles should exist). */
export function isWeekdayAfterOpenIst(nowUtcMs = Date.now()): boolean {
  const ist = new Date(nowUtcMs + IST_OFFSET * 1000)
  const day = ist.getUTCDay()
  if (day === 0 || day === 6) return false
  return ist.getUTCHours() * 60 + ist.getUTCMinutes() >= 9 * 60 + 16
}

function fitChartViewportToLiveEdge(
  chart: Chart,
  arr: Candle[],
  linkGroup: LinkGroup | null | undefined,
  visibleBars?: number,
  compact?: boolean
) {
  const targetBars = visibleBars ?? (compact ? COMPACT_VISIBLE_BARS : undefined)
  const rightPad = compact ? COMPACT_RIGHT_PAD : DESKTOP_RIGHT_PAD
  let syncedFromPeer = false
  if (linkGroup && chart.dataLayer?.length > 0) {
    const peer = linkGroup.members().find((m) => m !== chart && (m.dataLayer?.length ?? 0) > 0)
    const peerRange = peer?.getVisibleLogicalRange()
    if (peer && peerRange) {
      const fromTime = peer.dataLayer.indexToTimeFloat(peerRange.from)
      const toTime = peer.dataLayer.indexToTimeFloat(peerRange.to)
      const fromIdx = chart.dataLayer.timeToIndexFloat(fromTime)
      const toIdx = chart.dataLayer.timeToIndexFloat(toTime)
      const nearLiveEdge = toIdx >= arr.length - 1 - Math.max(targetBars ?? 50, 50)
      if (
        Number.isFinite(fromIdx) &&
        Number.isFinite(toIdx) &&
        toIdx > fromIdx &&
        fromIdx < arr.length - 2 &&
        toIdx > 1 &&
        nearLiveEdge
      ) {
        try {
          chart.setVisibleLogicalRange({ from: fromIdx, to: toIdx })
          syncedFromPeer = true
        } catch {
          /* fall through to default window */
        }
      }
    }
  }
  if (!syncedFromPeer) {
    chart.fitContent()
    if (targetBars && arr.length > targetBars) {
      const to = arr.length - 1 + rightPad
      try {
        chart.setVisibleLogicalRange({ from: to - targetBars, to })
      } catch {
        /* keep fitContent range if width is not measured yet */
      }
    }
  }
}

interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

// Indices trade no volume of their own (the backend sends 0), so their charts
// draw no volume bars and no volume readout, as /trading treats its quote-only
// exchanges. Every one of those ends in `_INDEX`.
const hasVolume = (exchange: string) => !exchange.endsWith('_INDEX')

export function isValidOhlc(k: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'>): boolean {
  return (
    Number.isFinite(k.time) &&
    Number.isFinite(k.open) &&
    Number.isFinite(k.high) &&
    Number.isFinite(k.low) &&
    Number.isFinite(k.close) &&
    k.open > 0 &&
    k.high > 0 &&
    k.low > 0 &&
    k.close > 0
  )
}

function normalizeCandle(k: Candle): Candle {
  return {
    ...k,
    volume: Number.isFinite(k.volume) && k.volume > 0 ? k.volume : 0,
  }
}

function snapPriceLevel(price: number, tickStep: number, decimals: number): number {
  const step = tickStep > 0 ? tickStep : 10 ** -decimals
  const snapped = Math.round(price / step) * step
  return Number(Math.max(step, snapped).toFixed(decimals))
}

function defaultTickStep(exchange: string, decimals: number, tickSize?: number): number {
  if (tickSize != null && Number.isFinite(tickSize) && tickSize > 0) return tickSize
  return exchange === 'NFO' || exchange === 'BFO' ? 0.05 : 10 ** -decimals
}

export function parseTickEpochSec(ts: unknown): number {
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    if (ts > 1e15) return Math.floor(ts / 1e6)
    return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts)
  }
  if (typeof ts === 'string') {
    const s = ts.trim()
    if (s) {
      if (/^\d+(\.\d+)?$/.test(s)) {
        const n = Number(s)
        if (Number.isFinite(n) && n > 0) {
          if (n > 1e15) return Math.floor(n / 1e6)
          return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n)
        }
      }
      // Kotak index tvalue arrives as DD/MM/YYYY HH:MM:SS in IST; Date.parse
      // reads slash dates as MM/DD/YYYY (turning 07/12 into July 12).
      const dmy = s.match(/^(\d{2})[/-](\d{2})[/-](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/)
      if (dmy) {
        const [, dd, mm, yyyy, hh = '00', min = '00', sec = '00'] = dmy
        const ms = Date.UTC(+yyyy, +mm - 1, +dd, +hh, +min, +sec) - IST_OFFSET * 1000
        if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000)
      }
      // Naive YYYY-MM-DD HH:MM:SS (without timezone offset/Z) should always be
      // interpreted in IST rather than the user's browser timezone.
      const ymdNaive = s.match(/^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
      if (ymdNaive) {
        const [, yyyy, mm, dd, hh, min, sec = '00'] = ymdNaive
        const ms = Date.UTC(+yyyy, +mm - 1, +dd, +hh, +min, +sec) - IST_OFFSET * 1000
        if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000)
      }
      const parsed = Date.parse(s)
      if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed / 1000)
    }
  }
  return Math.floor(Date.now() / 1000)
}

function buildScalperTheme(
  mode: Parameters<typeof buildChartTheme>[0],
  appMode: Parameters<typeof buildChartTheme>[1],
  compact = false,
  themeId?: ScalpThemeId,
  mobileFont?: number
) {
  const p = getScalpTheme(themeId)
  return {
    ...buildChartTheme(mode, appMode),
    ...(compact ? { axisFontSize: mobileFont ?? 10 } : {}),
    background: p.background,
    grid: p.grid,
    axisText: p.axisText,
    axisLine: p.axisLine,
    paneSeparator: p.paneSeparator,
    crosshair: p.crosshair,
    crosshairLabelBackground: p.crosshairLabelBackground,
    upColor: p.upColor,
    downColor: p.downColor,
    wickUpColor: p.upColor,
    wickDownColor: p.downColor,
    lastPriceUp: p.upColor,
    lastPriceDown: p.downColor,
    lastPriceText: mobileFont ? '#09121c' : '#FFFFFF',
  }
}

export interface ScalpPositionLine {
  entryPrice?: number
  netQty?: number
  sl?: number
  target?: number
  tickSize?: number
}

export interface ScalpSpotTriggerItem {
  key: string
  shortLabel: string
  high?: number | null
  low?: number | null
  bias?: SpotBias
  tickSize?: number
  refSpotPrice?: number | null
}

export interface ScalpSpotEntryItem {
  entryId: string
  optionType: 'CE' | 'PE'
  lots: number
  triggerPrice: number
  triggerDir: 'above' | 'below'
  slPrice?: number | null
  tpPrice?: number | null
}

type ChartPriceLine = ReturnType<Chart['addPriceLine']>
type ScalpLineId = string

const SPOT_LINE_RE = /^scalp-idx::(.+)::(high|low)$/
const SPOT_CLOSE_RE = /^scalp-idx::(.+)::(high|low)::close$/
const ENTRY_LINE_RE = /^scalp-ent::(.+?)::(entry|sl|tp)$/
const ENTRY_CLOSE_RE = /^scalp-ent::(.+?)::(entry|sl|tp)::close$/

function parseSpotLineId(
  id: string | null | undefined
): { key: string; bound: 'high' | 'low' } | null {
  if (!id) return null
  const m = id.match(SPOT_LINE_RE)
  return m ? { key: m[1], bound: m[2] as 'high' | 'low' } : null
}

function parseSpotCloseId(
  id: string | null | undefined
): { key: string; bound: 'high' | 'low' } | null {
  if (!id) return null
  const m = id.match(SPOT_CLOSE_RE)
  return m ? { key: m[1], bound: m[2] as 'high' | 'low' } : null
}

function parseEntryLineId(
  id: string | null | undefined
): { entryId: string; which: 'entry' | 'sl' | 'tp' } | null {
  if (!id) return null
  const m = id.match(ENTRY_LINE_RE)
  return m ? { entryId: m[1], which: m[2] as 'entry' | 'sl' | 'tp' } : null
}

function parseEntryCloseId(
  id: string | null | undefined
): { entryId: string; which: 'entry' | 'sl' | 'tp' } | null {
  if (!id) return null
  const m = id.match(ENTRY_CLOSE_RE)
  return m ? { entryId: m[1], which: m[2] as 'entry' | 'sl' | 'tp' } : null
}

function formatPtsDelta(delta: number, decimals: number): string {
  const sign = delta >= 0 ? '+' : ''
  return `${sign}${delta.toFixed(decimals)} pts`
}

function optionPointsFromEntry(price: number, entryPrice: number, isLong: boolean): number {
  return isLong ? price - entryPrice : entryPrice - price
}

function spotPointsFromRef(price: number, refPrice: number, bias: SpotBias = 'neutral'): number {
  return bias === 'bearish' ? refPrice - price : price - refPrice
}

function spotTriggerLabel(
  item: ScalpSpotTriggerItem,
  price: number,
  fallbackSpotLtp: number,
  decimals: number
): string {
  const ref = item.refSpotPrice && item.refSpotPrice > 0 ? item.refSpotPrice : fallbackSpotLtp
  if (!(ref > 0)) return item.shortLabel
  const pts = spotPointsFromRef(price, ref, item.bias ?? 'neutral')
  return `${item.shortLabel} · ${formatPtsDelta(pts, decimals)}`
}

function entryLegPtsLabel(
  ent: ScalpSpotEntryItem,
  targetPrice: number,
  entryPrice: number,
  decimals: number
): string {
  const legTag = `${ent.lots}L ATM ${ent.optionType}`
  if (!(entryPrice > 0)) return legTag
  const pts = spotPointsFromRef(
    targetPrice,
    entryPrice,
    ent.optionType === 'PE' ? 'bearish' : 'bullish'
  )
  return `${legTag} · ${formatPtsDelta(pts, decimals)}`
}

export function ScalpChart({
  symbol,
  exchange,
  interval,
  title,
  showOhlc = true,
  compact = false,
  visibleBars,
  linkGroup,
  alignNonce = 0,
  positionLine,
  showVwap = false,
  netBreakEven,
  onUpdateLevels,
  onClearLevel,
  onInvalidLevel,
  spotTriggers,
  onUpdateSpotTrigger,
  onClearSpotTrigger,
  spotEntries,
  onUpdateSpotEntry,
  onClearSpotEntry,
  armedEntryPick = false,
  onPickEntryPrice,
  enableDrawings = false,
  activeDrawTool = null,
  onDrawToolChange,
  drawApiRef,
  themeId = 'vega',
  hideVolume = false,
  hideTimeAxis = false,
  hideLegend = false,
  priceAxisWidth,
  mobileFont,
  showIndexLevels = false,
  prevClose = null,
  showOiProfile = false,
  oiProfile = null,
}: {
  symbol: string
  exchange: string
  interval: string
  title?: string
  showOhlc?: boolean
  compact?: boolean
  visibleBars?: number
  linkGroup?: LinkGroup | null
  alignNonce?: number
  showVwap?: boolean
  netBreakEven?: number
  positionLine?: ScalpPositionLine | null
  onUpdateLevels?: (next: { sl?: number; target?: number }) => void
  onClearLevel?: (which: 'sl' | 'target') => void
  onInvalidLevel?: (message: string) => void
  spotTriggers?: ScalpSpotTriggerItem[] | null
  onUpdateSpotTrigger?: (key: string, next: { high?: number; low?: number }) => void
  onClearSpotTrigger?: (key: string, which: 'high' | 'low') => void
  spotEntries?: ScalpSpotEntryItem[] | null
  onUpdateSpotEntry?: (
    entryId: string,
    next: {
      triggerPrice?: number
      triggerDir?: 'above' | 'below'
      slPrice?: number | null
      tpPrice?: number | null
    }
  ) => void
  onClearSpotEntry?: (entryId: string, which: 'entry' | 'sl' | 'tp') => void
  armedEntryPick?: boolean
  onPickEntryPrice?: (price: number) => void
  enableDrawings?: boolean
  activeDrawTool?: ScalpDrawTool
  onDrawToolChange?: (tool: ScalpDrawTool) => void
  drawApiRef?: MutableRefObject<{ undo: () => void; clearAll: () => void } | null>
  themeId?: ScalpThemeId
  hideVolume?: boolean
  hideTimeAxis?: boolean
  hideLegend?: boolean
  mobileFont?: number
  priceAxisWidth?: number
  showIndexLevels?: boolean
  prevClose?: number | null
  showOiProfile?: boolean
  oiProfile?: OIProfileData | null
}) {
  const mode = useThemeStore((s) => s.mode)
  const appMode = useThemeStore((s) => s.appMode)
  const palette = getScalpTheme(themeId)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const legendRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<Chart | null>(null)
  const drawCtrlRef = useRef<DrawingController | null>(null)
  const activeDrawToolRef = useRef<ScalpDrawTool>(activeDrawTool)
  activeDrawToolRef.current = activeDrawTool
  const onDrawToolChangeRef = useRef(onDrawToolChange)
  onDrawToolChangeRef.current = onDrawToolChange
  const syncingDrawToolRef = useRef(false)
  const candleRef = useRef<SeriesApi | null>(null)
  const volRef = useRef<SeriesApi | null>(null)
  const priceLinesRef = useRef<IPrimitive[]>([])
  const indexLevelsPrimRef = useRef<{
    bg: NiftyLevelsPrimitive
    axis: NiftyLevelsAxisPrimitive
  } | null>(null)
  const indexLevelsOptsRef = useRef({
    visible: Boolean(showIndexLevels),
    compact: Boolean(compact),
    prevClose: prevClose ?? null,
  })
  const oiProfilePrimRef = useRef<OIProfilePrimitive | null>(null)
  const oiProfileOptsRef = useRef({
    visible: Boolean(showOiProfile),
    compact: Boolean(compact),
    data: oiProfile ?? null,
  })
  const lineByIdRef = useRef<Map<ScalpLineId, ChartPriceLine>>(new Map())
  const draggingRef = useRef<{
    id: ScalpLineId
    line: ChartPriceLine
    startPrice: number
  } | null>(null)
  const appliedPriceKeyRef = useRef<string>('')
  const renderLegendRef = useRef<(time?: number) => void>(() => {})
  // The bar under the pointer, in the model's time base, or null when the
  // pointer is off the chart. Kept so a live tick redraws the legend for the
  // bar being read rather than snapping it to the latest one.
  const hoveredTimeRef = useRef<number | null>(null)
  const intervalRef = useRef<string>(interval)

  // Authoritative model: bucket time -> candle. Completed bars are reconciled
  // from broker history; the current bucket is built live from ticks.
  const candlesRef = useRef<Map<number, Candle>>(new Map())
  const [studyLayer] = useState(() => new StudyLayer())
  const sortedRef = useRef<Candle[]>([])
  const idxByTimeRef = useRef<Map<number, number>>(new Map())
  const currentBucketRef = useRef<number | null>(null)
  const tradingDateRef = useRef<string | null>(null)
  const intervalSecRef = useRef<number>(INTERVAL_SEC[interval] ?? 60)
  const barStartVolRef = useRef<number | null>(null)
  const readyRef = useRef(false)
  const modelKey = `${exchange}:${symbol}:${interval}`
  const loadedModelKeyRef = useRef<string>('')
  const linkGroupRef = useRef<LinkGroup | null | undefined>(linkGroup)
  linkGroupRef.current = linkGroup
  const lastLtpRef = useRef<number>(0)
  const [dragEndNonce, setDragEndNonce] = useState(0)
  const priceUpdateDeferredRef = useRef(false)
  const dragMetaRef = useRef<{
    posEntry: number
    posNetQty: number
    decimals: number
    tickStep: number
    spotTriggers: ScalpSpotTriggerItem[]
    spotEntries: ScalpSpotEntryItem[]
    armedEntryPick: boolean
    onUpdateLevels?: (next: { sl?: number; target?: number }) => void
    onClearLevel?: (which: 'sl' | 'target') => void
    onUpdateSpotTrigger?: (key: string, next: { high?: number; low?: number }) => void
    onClearSpotTrigger?: (key: string, which: 'high' | 'low') => void
    onUpdateSpotEntry?: (
      entryId: string,
      next: {
        triggerPrice?: number
        triggerDir?: 'above' | 'below'
        slPrice?: number | null
        tpPrice?: number | null
      }
    ) => void
    onClearSpotEntry?: (entryId: string, which: 'entry' | 'sl' | 'tp') => void
    onPickEntryPrice?: (price: number) => void
    onInvalidLevel?: (message: string) => void
  }>({
    posEntry: 0,
    posNetQty: 0,
    decimals: 2,
    tickStep: 0.05,
    spotTriggers: [],
    spotEntries: [],
    armedEntryPick: false,
  })

  const [status, setStatus] = useState('')

  const enabled = !!(symbol && exchange)
  const { data } = useMarketData({
    symbols: enabled ? [{ symbol, exchange }] : [],
    mode: 'Quote',
    enabled,
    autoReconnect: true,
  })

  // Volume as /trading draws it by default: the candle pair, half way to the
  // background. Read from the chart's live theme, so a theme switch recolours it.
  const volumeBar = (k: Candle, prevClose: number | undefined) => {
    const theme = chartRef.current?.theme()
    const style = theme
      ? quietVolumeStyle({ upColor: theme.upColor, downColor: theme.downColor }, theme.background)
      : {}
    return volumePoint(toBar(k), prevClose, k.volume, style, true)
  }

  // Create the chart once per symbol/exchange (candles + volume). The theme is
  // read for the initial colours only; theme changes are applied by the
  // separate re-theme effect below, so it is intentionally not a dependency.
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme excluded; handled by the re-theme effect
  useEffect(() => {
    const container = containerRef.current
    if (!container || !enabled) return

    // Currency derivatives (CDS/BCD) price to 4 decimals; everything else to 2.
    const decimals = priceDecimals(exchange)

    const targetVisibleBars = visibleBars ?? (compact ? COMPACT_VISIBLE_BARS : undefined)
    const rightPad = compact ? COMPACT_RIGHT_PAD : DESKTOP_RIGHT_PAD
    const resolvedAxisWidth = priceAxisWidth ?? (compact ? 52 : undefined)
    const resolvedTimeHeight = hideTimeAxis
      ? 0
      : compact
        ? mobileFont
          ? Math.ceil(mobileFont * 2.2)
          : 20
        : undefined

    const chart = createChart(container, {
      theme: buildScalperTheme(mode, appMode, compact, themeId, mobileFont),
      // See the module docstring: the arrow keys belong to order entry.
      shortcuts: false,
      // Hide OpenAlgo corner watermark logo on compact scalper panes.
      branding: false,
      // The hover zoom rail is chrome a 340px chart has no room for.
      timeNavigator: false,
      // The countdown to the forming candle's close, under the last price, as
      // /trading shows it. Off in the engine by default; a live chart is the
      // case it is for.
      axisChrome: { barCountdown: true },
      ...(resolvedAxisWidth !== undefined ? { priceAxisWidth: resolvedAxisWidth } : {}),
      ...(resolvedTimeHeight !== undefined ? { timeAxisHeight: resolvedTimeHeight } : {}),
      ...(targetVisibleBars
        ? {
            timeScale: { rightOffset: rightPad, minBarSpacing: 2 },
            navigation: { defaultVisibleBars: targetVisibleBars },
            zoomAnchor: 'right' as const,
            doubleClick: 'reset' as const,
          }
        : {}),
      ariaLabel: `${symbol} ${exchange} price chart`,
    })
    chart.setDataContext({ symbol, exchange, interval })
    const candle = chart.addSeries('candlestick', {
      priceFormat: { type: 'price', precision: decimals, minMove: 10 ** -decimals },
    })
    // '' is the hidden overlay scale: the histogram sits under the candles and
    // draws no axis of its own, pinned to the bottom fifth.
    const vol = chart.addSeries('histogram', {
      paneIndex: 0,
      priceScaleId: '',
      priceFormat: { type: 'volume' },
    })
    vol.priceScale().setOptions({ marginTop: compact ? 0.85 : 0.82, marginBottom: 0 })
    if (!hasVolume(exchange) || hideVolume) vol.applyOptions({ visible: false })

    chartRef.current = chart
    candleRef.current = candle
    volRef.current = vol
    linkGroupRef.current?.add(chart)
    appliedPriceKeyRef.current = ''

    if (typeof chart.addPrimitive === 'function') {
      const opts = {
        visible: indexLevelsOptsRef.current.visible,
        compact: indexLevelsOptsRef.current.compact,
        baseStep: 50,
        prevClose: indexLevelsOptsRef.current.prevClose,
      }
      const bg = new NiftyLevelsPrimitive(opts)
      const axis = new NiftyLevelsAxisPrimitive(opts)
      chart.addPrimitive(bg)
      chart.addPrimitive(axis)
      indexLevelsPrimRef.current = { bg, axis }

      const oiPrim = new OIProfilePrimitive({
        visible: oiProfileOptsRef.current.visible,
        compact: oiProfileOptsRef.current.compact,
        data: oiProfileOptsRef.current.data,
      })
      chart.addPrimitive(oiPrim)
      chart.addPrimitive(studyLayer)
      oiProfilePrimRef.current = oiPrim
    }

    const applyInitialViewport = (arr: Candle[]) => {
      fitChartViewportToLiveEdge(chart, arr, linkGroupRef.current, visibleBars, compact)
    }

    // OHLC legend overlay: hovered bar, or the last bar when not hovering.
    // `time` is in the model's IST-shifted base. Built and rendered by the same
    // two functions as the /trading legend, so the two read alike.
    const renderLegend = (time = hoveredTimeRef.current ?? undefined) => {
      const el = legendRef.current
      const arr = sortedRef.current
      if (!el) return
      if (!arr.length) {
        if (!showOhlc) {
          el.innerHTML = legendHtml([
            { text: symbol, tone: 'symbol' },
            { text: `· ${intervalRef.current} · ${exchange}`, tone: 'meta' },
          ])
        } else {
          el.innerHTML = ''
        }
        return
      }
      let idx = arr.length - 1
      if (time != null) {
        const i = idxByTimeRef.current.get(time)
        if (i != null) idx = i
      }
      const bar = arr[idx]
      const runs = buildChartLegend({
        symbol,
        interval: intervalRef.current,
        exchange,
        lotsize: null,
        bar: hasVolume(exchange) ? bar : { ...bar, volume: undefined },
        prevClose: idx > 0 ? arr[idx - 1].close : null,
        fmt: (n) => n.toFixed(decimals),
        fmtVolume: compactVolume,
      })
      const visibleRuns = showOhlc
        ? runs
        : runs.filter((run) => run.tone === 'symbol' || run.tone === 'meta')
      // The volume readout is a show/hide switch on /trading. The scalper has
      // no such switch, so it renders as plain text rather than as a control
      // that does nothing.
      el.innerHTML = legendHtml(visibleRuns.map((run) => ({ ...run, action: undefined })))
    }
    renderLegendRef.current = renderLegend
    // The engine reports the hovered bar in real UTC seconds; the model is keyed
    // in the shifted base, so the shift goes back on for the lookup.
    const offCrosshair = chart.subscribeCrosshairMove((e) => {
      hoveredTimeRef.current = e.time == null ? null : e.time + IST_OFFSET
      renderLegend()
    })

    const unsubs: Array<() => void> = [offCrosshair]
    const isScalpLineId = (id: string): id is ScalpLineId =>
      id === 'scalp-entry' ||
      id === 'scalp-sl' ||
      id === 'scalp-tgt' ||
      parseSpotLineId(id) !== null ||
      parseEntryLineId(id) !== null

    const restoreEntryLine = (line: ChartPriceLine, startPrice: number, isLong: boolean) => {
      line.setPrice(startPrice)
      line.setOptions?.({
        badge: isLong ? 'LONG' : 'SHORT',
        color: isLong ? '#10B981' : '#EF4444',
        leftLabel: undefined,
      })
    }

    const updateLineLeftLabel = (line: ChartPriceLine, text: string | undefined) => {
      if (text !== undefined && typeof line.setLeftLabel === 'function') {
        line.setLeftLabel(text)
      } else {
        line.setOptions?.({ leftLabel: text })
      }
    }

    const syncDraggedLineLabel = (id: string, price: number) => {
      const meta = dragMetaRef.current
      if (id === 'scalp-sl' || id === 'scalp-tgt') {
        if (meta.posEntry > 0) {
          const pts = optionPointsFromEntry(price, meta.posEntry, meta.posNetQty >= 0)
          updateLineLeftLabel(lineByIdRef.current.get(id)!, formatPtsDelta(pts, meta.decimals))
        }
        return
      }
      const spotHit = parseSpotLineId(id)
      if (spotHit) {
        const item = meta.spotTriggers.find((t) => t.key === spotHit.key)
        const line = lineByIdRef.current.get(id)
        if (item && line) {
          updateLineLeftLabel(
            line,
            spotTriggerLabel(item, price, lastLtpRef.current, meta.decimals)
          )
        }
        return
      }
      const entryHit = parseEntryLineId(id)
      if (entryHit) {
        const curEntry = meta.spotEntries.find((e) => e.entryId === entryHit.entryId)
        if (!curEntry) return
        if (entryHit.which === 'entry') {
          if (curEntry.slPrice != null) {
            const slLine = lineByIdRef.current.get(`scalp-ent::${curEntry.entryId}::sl`)
            if (slLine) {
              updateLineLeftLabel(
                slLine,
                entryLegPtsLabel(curEntry, curEntry.slPrice, price, meta.decimals)
              )
            }
          }
          if (curEntry.tpPrice != null) {
            const tpLine = lineByIdRef.current.get(`scalp-ent::${curEntry.entryId}::tp`)
            if (tpLine) {
              updateLineLeftLabel(
                tpLine,
                entryLegPtsLabel(curEntry, curEntry.tpPrice, price, meta.decimals)
              )
            }
          }
          return
        }
        const line = lineByIdRef.current.get(id)
        if (line) {
          updateLineLeftLabel(
            line,
            entryLegPtsLabel(curEntry, price, curEntry.triggerPrice, meta.decimals)
          )
        }
      }
    }

    const beginDrag = (id: string) => {
      if (!isScalpLineId(id)) return
      const spotHit = parseSpotLineId(id)
      const entryHit = parseEntryLineId(id)
      const canDrag = spotHit
        ? Boolean(dragMetaRef.current.onUpdateSpotTrigger)
        : entryHit
          ? Boolean(dragMetaRef.current.onUpdateSpotEntry)
          : Boolean(dragMetaRef.current.onUpdateLevels)
      if (!canDrag) return
      if (draggingRef.current?.id === id) return
      const line = lineByIdRef.current.get(id)
      if (!line) return
      const startPrice = line.price
      draggingRef.current = { id, line, startPrice }
      line.setDragGhost?.(startPrice)
    }

    const moveDrag = (id: string, price: number) => {
      const active = draggingRef.current
      if (!active || active.id !== id || !Number.isFinite(price) || price <= 0) return
      const meta = dragMetaRef.current
      const snapped = snapPriceLevel(price, meta.tickStep, meta.decimals)
      active.line.setPrice(snapped)
      if (active.id === 'scalp-entry') {
        const refP = lastLtpRef.current > 0 ? lastLtpRef.current : meta.posEntry
        const isLong = meta.posNetQty >= 0
        const isSlSide = isLong ? snapped < refP : snapped > refP
        const ptsText =
          meta.posEntry > 0
            ? formatPtsDelta(optionPointsFromEntry(snapped, meta.posEntry, isLong), meta.decimals)
            : undefined
        active.line.setOptions?.({
          badge: isSlSide ? 'DROP SL' : 'DROP TP',
          color: isSlSide ? '#EF4444' : '#4EDEA3',
          leftLabel: ptsText,
        })
      } else {
        syncDraggedLineLabel(active.id, snapped)
      }
    }

    const flushDeferredPriceUpdate = () => {
      if (priceUpdateDeferredRef.current) {
        priceUpdateDeferredRef.current = false
        setDragEndNonce((n) => n + 1)
      }
    }

    const revertLineToStart = (active: {
      id: string
      line: ChartPriceLine
      startPrice: number
    }) => {
      active.line.setPrice(active.startPrice)
      syncDraggedLineLabel(active.id, active.startPrice)
      flushDeferredPriceUpdate()
    }

    const cancelDrag = (id: string) => {
      const active = draggingRef.current
      if (!active || active.id !== id) return
      draggingRef.current = null
      active.line.setDragGhost?.(null)
      if (active.id === 'scalp-entry') {
        restoreEntryLine(active.line, active.startPrice, dragMetaRef.current.posNetQty >= 0)
        flushDeferredPriceUpdate()
      } else {
        revertLineToStart(active)
      }
    }

    const commitDrag = (id: string, rawInputPrice: number) => {
      const active = draggingRef.current
      if (!active || active.id !== id) return
      draggingRef.current = null
      active.line.setDragGhost?.(null)

      const meta = dragMetaRef.current
      const isLong = meta.posNetQty >= 0
      const rawPrice =
        Number.isFinite(rawInputPrice) && rawInputPrice > 0 ? rawInputPrice : active.startPrice
      const finalPrice = snapPriceLevel(rawPrice, meta.tickStep, meta.decimals)
      const refP = lastLtpRef.current > 0 ? lastLtpRef.current : meta.posEntry
      const moved = Math.abs(finalPrice - active.startPrice) >= meta.tickStep * 0.5

      if (active.id === 'scalp-entry') {
        restoreEntryLine(active.line, active.startPrice, isLong)
        if (!moved || !(refP > 0) || Math.abs(finalPrice - refP) < meta.tickStep) {
          flushDeferredPriceUpdate()
          return
        }
        const kind = isLong
          ? finalPrice < refP
            ? 'sl'
            : 'target'
          : finalPrice > refP
            ? 'sl'
            : 'target'
        appliedPriceKeyRef.current = ''
        meta.onUpdateLevels?.({ [kind]: finalPrice })
        flushDeferredPriceUpdate()
        return
      }

      if (!moved) {
        revertLineToStart(active)
        return
      }

      const spotHit = parseSpotLineId(active.id)
      if (spotHit) {
        if (refP > 0) {
          if (spotHit.bound === 'high' && finalPrice <= refP) {
            revertLineToStart(active)
            meta.onInvalidLevel?.('Upper spot trigger must stay above current spot price')
            return
          }
          if (spotHit.bound === 'low' && finalPrice >= refP) {
            revertLineToStart(active)
            meta.onInvalidLevel?.('Lower spot trigger must stay below current spot price')
            return
          }
        }
        active.line.setPrice(finalPrice)
        appliedPriceKeyRef.current = ''
        meta.onUpdateSpotTrigger?.(spotHit.key, { [spotHit.bound]: finalPrice })
        flushDeferredPriceUpdate()
        return
      }

      const entryHit = parseEntryLineId(active.id)
      if (entryHit) {
        const curEntry = meta.spotEntries.find((e) => e.entryId === entryHit.entryId)
        if (!curEntry) {
          revertLineToStart(active)
          return
        }
        const isCe = curEntry.optionType === 'CE'
        if (entryHit.which === 'entry') {
          if (
            curEntry.slPrice != null &&
            (isCe ? curEntry.slPrice >= finalPrice : curEntry.slPrice <= finalPrice)
          ) {
            revertLineToStart(active)
            meta.onInvalidLevel?.('Entry cannot cross Pre-SL')
            return
          }
          if (
            curEntry.tpPrice != null &&
            (isCe ? curEntry.tpPrice <= finalPrice : curEntry.tpPrice >= finalPrice)
          ) {
            revertLineToStart(active)
            meta.onInvalidLevel?.('Entry cannot cross Pre-TP')
            return
          }
          const nextDir: 'above' | 'below' =
            refP > 0 ? (finalPrice >= refP ? 'above' : 'below') : curEntry.triggerDir
          active.line.setPrice(finalPrice)
          appliedPriceKeyRef.current = ''
          meta.onUpdateSpotEntry?.(curEntry.entryId, {
            triggerPrice: finalPrice,
            triggerDir: nextDir,
          })
          flushDeferredPriceUpdate()
          return
        }
        if (entryHit.which === 'sl') {
          const valid = isCe
            ? finalPrice < curEntry.triggerPrice
            : finalPrice > curEntry.triggerPrice
          if (!valid) {
            revertLineToStart(active)
            meta.onInvalidLevel?.(
              isCe ? 'Call Pre-SL must stay below Entry' : 'Put Pre-SL must stay above Entry'
            )
            return
          }
          active.line.setPrice(finalPrice)
          appliedPriceKeyRef.current = ''
          meta.onUpdateSpotEntry?.(curEntry.entryId, { slPrice: finalPrice })
          flushDeferredPriceUpdate()
          return
        }
        const validTp = isCe
          ? finalPrice > curEntry.triggerPrice
          : finalPrice < curEntry.triggerPrice
        if (!validTp) {
          revertLineToStart(active)
          meta.onInvalidLevel?.(
            isCe ? 'Call Pre-TP must stay above Entry' : 'Put Pre-TP must stay below Entry'
          )
          return
        }
        active.line.setPrice(finalPrice)
        appliedPriceKeyRef.current = ''
        meta.onUpdateSpotEntry?.(curEntry.entryId, { tpPrice: finalPrice })
        flushDeferredPriceUpdate()
        return
      }

      if (refP > 0) {
        if (active.id === 'scalp-sl') {
          const valid = isLong ? finalPrice < refP : finalPrice > refP
          if (!valid) {
            revertLineToStart(active)
            meta.onInvalidLevel?.(
              isLong
                ? 'Stop-loss must stay below current price'
                : 'Stop-loss must stay above current price'
            )
            return
          }
        } else if (active.id === 'scalp-tgt') {
          const valid = isLong ? finalPrice > refP : finalPrice < refP
          if (!valid) {
            revertLineToStart(active)
            meta.onInvalidLevel?.(
              isLong
                ? 'Target must stay above current price'
                : 'Target must stay below current price'
            )
            return
          }
        }
      }

      active.line.setPrice(finalPrice)
      appliedPriceKeyRef.current = ''
      meta.onUpdateLevels?.(active.id === 'scalp-sl' ? { sl: finalPrice } : { target: finalPrice })
      flushDeferredPriceUpdate()
    }

    // openalgo-charts only arms primitive dragging on `ns-resize` PriceLines when at
    // least one `subscribeDrag` listener is registered on the chart instance.
    const hasSubscribeDrag = typeof chart.subscribeDrag === 'function'
    if (hasSubscribeDrag) {
      unsubs.push(
        chart.subscribeDrag(
          (id, price) => {
            if (!draggingRef.current) beginDrag(id)
            moveDrag(id, price)
          },
          (id, price) => {
            commitDrag(id, price)
          }
        )
      )
    }

    if (typeof chart.on === 'function') {
      unsubs.push(
        chart.on('drag:start', (e) => beginDrag(e.id)),
        chart.on('drag:cancel', (e) => cancelDrag(e.id)),
        chart.on('click', (e) => {
          if (e.id === 'scalp-sl::close') {
            dragMetaRef.current.onClearLevel?.('sl')
          } else if (e.id === 'scalp-tgt::close') {
            dragMetaRef.current.onClearLevel?.('target')
          } else {
            const spotClose = parseSpotCloseId(e.id)
            if (spotClose) {
              dragMetaRef.current.onClearSpotTrigger?.(spotClose.key, spotClose.bound)
              return
            }
            const entryClose = parseEntryCloseId(e.id)
            if (entryClose) {
              dragMetaRef.current.onClearSpotEntry?.(entryClose.entryId, entryClose.which)
              return
            }
            if (
              !e.id &&
              dragMetaRef.current.armedEntryPick &&
              e.price != null &&
              Number.isFinite(e.price) &&
              e.price > 0
            ) {
              const meta = dragMetaRef.current
              meta.onPickEntryPrice?.(snapPriceLevel(e.price, meta.tickStep, meta.decimals))
            }
          }
        })
      )
      if (!hasSubscribeDrag) {
        unsubs.push(
          chart.on('drag', (e) => moveDrag(e.id, e.price)),
          chart.on('drag:end', (e) => commitDrag(e.id, e.price))
        )
      }
    }

    // When the chart instance is recreated only for layout/axis props (e.g. mobile
    // 1-Chart <-> 2-Chart toggling hideTimeAxis), re-hydrate the existing bars
    // immediately so the canvas never blanks out waiting for a history refetch.
    if (loadedModelKeyRef.current === modelKey && sortedRef.current.length > 0) {
      const existing = sortedRef.current
      candle.setData(existing.map(toBar))
      vol.setData(existing.map((k, i) => volumeBar(k, existing[i - 1]?.close)))
      applyInitialViewport(existing)
      renderLegend()
      setStatus('')
    }

    return () => {
      for (const off of unsubs) off()
      draggingRef.current = null
      lineByIdRef.current.clear()
      hoveredTimeRef.current = null
      linkGroupRef.current?.remove(chart)
      for (const pl of priceLinesRef.current) {
        try {
          chart.removePrimitive?.(pl)
        } catch {
          /* already detached */
        }
      }
      priceLinesRef.current = []
      if (indexLevelsPrimRef.current) {
        try {
          chart.removePrimitive?.(indexLevelsPrimRef.current.bg)
          chart.removePrimitive?.(indexLevelsPrimRef.current.axis)
        } catch {
          /* already detached */
        }
        indexLevelsPrimRef.current = null
      }
      if (oiProfilePrimRef.current) {
        try {
          chart.removePrimitive?.(oiProfilePrimRef.current)
        } catch {
          /* already detached */
        }
        oiProfilePrimRef.current = null
      }
      appliedPriceKeyRef.current = ''
      drawCtrlRef.current = null
      if (typeof chart.addPrimitive === 'function') chart.removePrimitive?.(studyLayer)
      chart.destroy()
      // `destroy` releases the engine's listeners; clearing the host is what
      // guarantees the next symbol starts on an empty div rather than stacking
      // a second canvas on the first.
      container.innerHTML = ''
      chartRef.current = null
      candleRef.current = null
      volRef.current = null
    }
    // react-doctor-disable-next-line react-doctor/exhaustive-deps -- linkGroup is managed by its own effect so toggling it never recreates the canvas
  }, [symbol, exchange, enabled, compact, visibleBars, hideTimeAxis, priceAxisWidth, mobileFont])

  // Register/unregister crosshair & viewport linking without recreating the chart.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !linkGroup) return
    linkGroup.add(chart)
    return () => {
      linkGroup.remove(chart)
    }
  }, [linkGroup])

  // Load history for the selected interval and run the reconcile loop. Re-runs
  // on timeframe change (instant flip; chart instance reused).
  // biome-ignore lint/correctness/useExhaustiveDependencies: volumeBar reads refs only // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- the timer handle is cleared by the returned cleanup and disposed stops any reschedule
  useEffect(() => {
    const chart = chartRef.current
    const candle = candleRef.current
    const vol = volRef.current
    if (!chart || !candle || !vol || !enabled) return
    let disposed = false
    let inflight = false
    let hasHistory = false
    let timer: ReturnType<typeof setTimeout> | null = null

    candlesRef.current = new Map()
    sortedRef.current = []
    studyLayer.reset(sortedRef.current)
    idxByTimeRef.current = new Map()
    currentBucketRef.current = null
    tradingDateRef.current = null
    barStartVolRef.current = null
    intervalSecRef.current = INTERVAL_SEC[interval] ?? 60
    intervalRef.current = interval
    readyRef.current = false
    loadedModelKeyRef.current = modelKey
    chart.setDataContext({ symbol, exchange, interval })
    candle.setData([])
    vol.setData([])
    setStatus('loading...')

    const applyModel = (preserveRange: boolean) => {
      const currentChart = chartRef.current
      const currentCandle = candleRef.current
      const currentVol = volRef.current
      if (!currentChart || !currentCandle || !currentVol) return
      const arr = Array.from(candlesRef.current.values()).sort((a, b) => a.time - b.time)
      sortedRef.current = arr
      studyLayer.reset(arr)
      const idxMap = new Map<number, number>()
      arr.forEach((k, i) => idxMap.set(k.time, i))
      idxByTimeRef.current = idxMap

      const range = preserveRange ? currentChart.getVisibleLogicalRange() : null
      currentCandle.setData(arr.map(toBar))
      currentVol.setData(arr.map((k, i) => volumeBar(k, arr[i - 1]?.close)))
      if (range) {
        try {
          currentChart.setVisibleLogicalRange(range)
        } catch {
          /* range no longer valid */
        }
      } else {
        fitChartViewportToLiveEdge(currentChart, arr, linkGroupRef.current, visibleBars, compact)
      }
      renderLegendRef.current()
    }

    let consecutiveErrors = 0
    let staleDayRetries = 0
    let hiddenAtMs: number | null =
      typeof document !== 'undefined' && document.hidden ? Date.now() : null

    const isHistoryStaleForToday = () => {
      const todayIst = istDateStr()
      const d = tradingDateRef.current
      if (!hasHistory) return true
      if (!d || d >= todayIst) return false
      const cur = currentBucketRef.current
      const liveHasToday = cur != null && istDateStr(cur - IST_OFFSET) >= todayIst
      return liveHasToday || isWeekdayAfterOpenIst()
    }

    const reconcile = async (): Promise<boolean> => {
      if (disposed || inflight) return false
      if (typeof document !== 'undefined' && document.hidden) return false
      inflight = true
      try {
        const todayIst = istDateStr()
        // Never pin `date=` to a prior session; if initial load got yesterday
        // (e.g. stale broker node), omit `date` so we recover today's bars.
        const requestDate =
          hasHistory && tradingDateRef.current === todayIst ? tradingDateRef.current : undefined
        const d = await scalpingApi.getHistory(symbol, exchange, interval, requestDate)
        if (disposed || d.status !== 'success') {
          consecutiveErrors += 1
          return true
        }
        consecutiveErrors = 0
        const fetched = (d.candles || []).filter(isValidOhlc).map(normalizeCandle)
        if (!fetched.length) return false
        const prevDate = tradingDateRef.current
        if (d.date) tradingDateRef.current = d.date
        const dateAdvanced = Boolean(d.date && prevDate && d.date > prevDate)
        if (d.date && d.date >= todayIst) {
          staleDayRetries = 0
        } else if (isHistoryStaleForToday()) {
          staleDayRetries += 1
        }

        if (!hasHistory) {
          const curBucket = currentBucketRef.current
          const merged = new Map(candlesRef.current)
          for (const k of fetched) {
            if (!merged.has(k.time) || (curBucket != null && k.time < curBucket)) {
              merged.set(k.time, { ...k })
            }
          }
          candlesRef.current = merged
          const maxTime = fetched[fetched.length - 1].time
          if (currentBucketRef.current == null || maxTime > currentBucketRef.current) {
            currentBucketRef.current = maxTime
          }
          hasHistory = true
          readyRef.current = true
          setStatus('')
          chartRef.current?.setAutoScale?.(true)
          applyModel(false)
          return false
        }

        const cur = currentBucketRef.current
        const sec = intervalSecRef.current
        const wallNowBucket = Math.floor((Math.floor(Date.now() / 1000) + IST_OFFSET) / sec) * sec
        const wasSparse = candlesRef.current.size <= 1
        let changed = false
        let addedBars = 0
        for (const k of fetched) {
          const prev = candlesRef.current.get(k.time)
          const isCompletedOrGap =
            cur == null ||
            k.time < cur ||
            (k.time === cur && cur < wallNowBucket) ||
            (!prev && k.time > cur)
          if (!isCompletedOrGap) continue
          if (
            !prev ||
            prev.open !== k.open ||
            prev.high !== k.high ||
            prev.low !== k.low ||
            prev.close !== k.close ||
            prev.volume !== k.volume
          ) {
            if (!prev) addedBars += 1
            candlesRef.current.set(k.time, { ...k })
            changed = true
          }
        }
        const maxFetched = fetched[fetched.length - 1].time
        if (currentBucketRef.current == null || maxFetched > currentBucketRef.current) {
          currentBucketRef.current = maxFetched
        }
        if (changed) {
          const snapToLive = wasSparse || dateAdvanced || addedBars >= 3
          if (snapToLive) chartRef.current?.setAutoScale?.(true)
          applyModel(!snapToLive)
        }
        return false
      } catch {
        consecutiveErrors += 1
        return true
      } finally {
        inflight = false
      }
    }

    const schedule = (isErrorRetry = false) => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      let delay: number
      if (isErrorRetry) {
        delay =
          Math.min(45_000, 2_500 * 2 ** Math.min(Math.max(0, consecutiveErrors - 1), 4)) +
          Math.random() * 1_000
      } else if (isHistoryStaleForToday()) {
        const cur = currentBucketRef.current
        const liveHasToday = cur != null && istDateStr(cur - IST_OFFSET) >= istDateStr()
        const base = liveHasToday ? 5_000 : 10_000
        delay =
          Math.min(45_000, base * 2 ** Math.min(staleDayRetries, liveHasToday ? 2 : 3)) +
          Math.random() * 1_500
      } else {
        delay = 45_000 + Math.random() * 15_000
      }
      timer = setTimeout(async () => {
        const hadErr = await reconcile()
        if (!disposed) schedule(hadErr)
      }, delay)
    }

    const triggerResumeSync = () => {
      if (disposed || document.hidden || !readyRef.current) return
      const hiddenDuration = hiddenAtMs != null ? Date.now() - hiddenAtMs : 0
      hiddenAtMs = null
      if (hiddenDuration < 10_000 && !isHistoryStaleForToday()) return
      staleDayRetries = 0
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      timer = setTimeout(
        async () => {
          const hadErr = await reconcile()
          if (!disposed) schedule(hadErr)
        },
        150 + Math.random() * 350
      )
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtMs = Date.now()
        return
      }
      triggerResumeSync()
    }
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) triggerResumeSync()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', onPageShow)
    }

    scalpingApi
      .getHistory(symbol, exchange, interval)
      .then((d) => {
        if (disposed) return
        if (d.status !== 'success') {
          consecutiveErrors += 1
          readyRef.current = true
          setStatus(candlesRef.current.size ? '' : `error: ${d.message || 'history failed'}`)
          schedule(true)
          return
        }
        consecutiveErrors = 0
        const candles = (d.candles || []).filter(isValidOhlc).map(normalizeCandle)
        tradingDateRef.current = d.date || null
        if (!candles.length) {
          // No broker history (e.g. TradeSmart/Kotak index segments).
          // Build live from ticks without hammering /history every 2s.
          readyRef.current = true
          currentBucketRef.current = null
          setStatus('waiting for live ticks…')
          schedule(false)
          return
        }
        candlesRef.current = new Map(candles.map((k) => [k.time, { ...k }]))
        hasHistory = true
        applyModel(false)
        currentBucketRef.current = candles[candles.length - 1].time
        setStatus('')
        readyRef.current = true
        schedule(false)
      })
      .catch(() => {
        if (!disposed) {
          consecutiveErrors += 1
          readyRef.current = true
          setStatus(candlesRef.current.size ? '' : 'history fetch failed')
          schedule(true)
        }
      })

    return () => {
      disposed = true
      readyRef.current = false
      if (timer) clearTimeout(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pageshow', onPageShow)
      }
    }
  }, [symbol, exchange, interval, enabled])

  // Re-theme the chart without recreating it, and recolour the volume, whose
  // colours are baked into each bar. The legend inherits the page's text colour,
  // so it follows the theme on its own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: volumeBar reads refs only
  useEffect(() => {
    const chart = chartRef.current
    const vol = volRef.current
    if (!chart || !vol) return
    chart.setTheme(buildScalperTheme(mode, appMode, compact, themeId, mobileFont))
    const arr = sortedRef.current
    vol.setData(arr.map((k, i) => volumeBar(k, arr[i - 1]?.close)))
  }, [mode, appMode, compact, themeId, mobileFont])

  useEffect(() => {
    const vol = volRef.current
    if (!vol) return
    vol.applyOptions({ visible: hasVolume(exchange) && !hideVolume })
  }, [exchange, hideVolume])

  // Snap back to the default live-edge bar window when the host triggers alignNonce.
  useEffect(() => {
    if (!alignNonce) return
    const chart = chartRef.current
    const arr = sortedRef.current
    if (!chart || !arr.length) return
    chart.setAutoScale?.(true)
    const targetBars = visibleBars ?? (compact ? COMPACT_VISIBLE_BARS : undefined)
    const rightPad = compact ? COMPACT_RIGHT_PAD : DESKTOP_RIGHT_PAD
    if (targetBars && arr.length > targetBars) {
      const to = arr.length - 1 + rightPad
      try {
        chart.setVisibleLogicalRange({ from: to - targetBars, to })
        return
      } catch {
        /* fall back to fitContent */
      }
    }
    chart.fitContent()
  }, [alignNonce, visibleBars, compact])

  // Lazily attach Desktop drawing tools (rectangle, vertical-points, horizontal-line)
  // when enabled on the chart instance, and persist drawings per symbol/interval.
  useEffect(() => {
    const chart = chartRef.current
    if (!enableDrawings || !chart || !enabled) return
    let cancelled = false
    const storageKey = drawingStorageKey(symbol, exchange, interval)
    const cleanups: Array<() => void> = []

    attachScalpDrawings(chart)
      .then((ctrl) => {
        if (cancelled || !ctrl || chartRef.current !== chart) {
          ctrl?.destroy?.()
          return
        }
        drawCtrlRef.current = ctrl
        const saved = loadStoredDrawings(storageKey)
        if (saved) {
          try {
            ctrl.fromJSON(saved)
          } catch {
            /* ignore incompatible drawing snapshot */
          }
        }
        if (drawApiRef) {
          drawApiRef.current = {
            undo: () => {
              ctrl.undo()
              saveStoredDrawings(storageKey, ctrl.toJSON())
            },
            clearAll: () => {
              ctrl.clear()
              saveStoredDrawings(storageKey, ctrl.toJSON())
            },
          }
        }
        const syncToolToController = (tool: ScalpDrawTool) => {
          syncingDrawToolRef.current = true
          try {
            applyScalpDrawTool(ctrl, tool)
          } finally {
            syncingDrawToolRef.current = false
          }
        }
        if (activeDrawToolRef.current) {
          syncToolToController(activeDrawToolRef.current)
        }
        const persistDrawings = () => {
          saveStoredDrawings(storageKey, ctrl.toJSON())
        }
        const syncToolFromController = () => {
          if (syncingDrawToolRef.current) return
          const cur: ScalpDrawTool = ctrl.erasing()
            ? 'eraser'
            : ((ctrl.activeTool() as ScalpDrawTool) ?? null)
          if (cur !== activeDrawToolRef.current) {
            onDrawToolChangeRef.current?.(cur)
          }
        }
        if (typeof chart.on === 'function') {
          cleanups.push(
            chart.on('draw:add', persistDrawings),
            chart.on('draw:update', persistDrawings),
            chart.on('draw:remove', persistDrawings),
            chart.on('drawing:change', persistDrawings),
            chart.on('draw:tool', syncToolFromController),
            chart.on('draw:eraser', syncToolFromController)
          )
        }
      })
      .catch(() => {
        /* ignore draw chunk errors */
      })

    return () => {
      cancelled = true
      for (const off of cleanups) off()
      if (drawApiRef) drawApiRef.current = null
      const curCtrl = drawCtrlRef.current
      drawCtrlRef.current = null
      if (curCtrl) {
        try {
          if (curCtrl.erasing?.()) curCtrl.setEraser(false)
          if (curCtrl.activeTool?.()) curCtrl.setTool(null)
          curCtrl.destroy?.()
        } catch {
          /* ignore controller teardown errors */
        }
      }
    }
  }, [
    enableDrawings,
    enabled,
    symbol,
    exchange,
    interval,
    drawApiRef,
    compact,
    visibleBars,
    hideTimeAxis,
    priceAxisWidth,
    mobileFont,
  ])

  useEffect(() => {
    const ctrl = drawCtrlRef.current
    if (!enableDrawings || !ctrl) return
    syncingDrawToolRef.current = true
    try {
      applyScalpDrawTool(ctrl, activeDrawTool ?? null)
    } finally {
      syncingDrawToolRef.current = false
    }
  }, [enableDrawings, activeDrawTool])

  // Render horizontal Entry / SL / Target lines and per-position Index Spot Trigger lines.
  const posEntry = positionLine?.entryPrice ?? 0
  const posNetQty = positionLine?.netQty ?? 0
  const posSl = positionLine?.sl ?? 0
  const posTarget = positionLine?.target ?? 0
  const spotList = spotTriggers ?? []
  const entryList = spotEntries ?? []
  const spotTickOverride = spotList.find((t) => t.tickSize && t.tickSize > 0)?.tickSize
  const decimalsForExchange = priceDecimals(exchange)
  const resolvedTickStep = defaultTickStep(
    exchange,
    decimalsForExchange,
    positionLine?.tickSize ??
      spotTickOverride ??
      (spotList.length > 0 || entryList.length > 0 ? 0.05 : undefined)
  )
  const interactiveLevels = Boolean(onUpdateLevels)
  const hasClearHandler = Boolean(onClearLevel)
  const interactiveSpot = Boolean(onUpdateSpotTrigger)
  const hasSpotClear = Boolean(onClearSpotTrigger)
  const interactiveEntry = Boolean(onUpdateSpotEntry)
  const hasEntryClear = Boolean(onClearSpotEntry)

  const tick = data.get(`${exchange}:${symbol}`)?.data
  const ltp = tick?.ltp
  const ts = tick?.timestamp
  const tickVol = typeof tick?.volume === 'number' ? tick.volume : null
  const resolvedPrevClose =
    prevClose != null && Number.isFinite(prevClose) && prevClose > 0
      ? prevClose
      : tick?.close != null && Number.isFinite(tick.close) && tick.close > 0
        ? tick.close
        : null
  indexLevelsOptsRef.current = {
    visible: Boolean(showIndexLevels),
    compact: Boolean(compact),
    prevClose: resolvedPrevClose,
  }
  useEffect(() => {
    const opts = {
      visible: Boolean(showIndexLevels),
      compact: Boolean(compact),
      baseStep: 50,
      prevClose: resolvedPrevClose,
    }
    indexLevelsPrimRef.current?.bg.setOptions(opts)
    indexLevelsPrimRef.current?.axis.setOptions(opts)
  }, [showIndexLevels, compact, resolvedPrevClose])
  oiProfileOptsRef.current = {
    visible: Boolean(showOiProfile),
    compact: Boolean(compact),
    data: oiProfile ?? null,
  }
  useEffect(() => {
    oiProfilePrimRef.current?.setOptions({
      visible: Boolean(showOiProfile),
      compact: Boolean(compact),
      data: oiProfile ?? null,
    })
  }, [showOiProfile, compact, oiProfile])
  if (ltp != null && Number.isFinite(ltp) && ltp > 0) {
    lastLtpRef.current = ltp
  }

  dragMetaRef.current = {
    posEntry,
    posNetQty,
    decimals: decimalsForExchange,
    tickStep: resolvedTickStep,
    spotTriggers: spotList,
    spotEntries: entryList,
    armedEntryPick,
    onUpdateLevels,
    onClearLevel,
    onUpdateSpotTrigger,
    onClearSpotTrigger,
    onUpdateSpotEntry,
    onClearSpotEntry,
    onPickEntryPrice,
    onInvalidLevel,
  }

  useEffect(() => {
    const chart = chartRef.current
    if (!chart || typeof chart.addPriceLine !== 'function') return
    if (draggingRef.current) {
      priceUpdateDeferredRef.current = true
      return
    }
    void dragEndNonce

    const spotKeyPart = spotList
      .map(
        (t) =>
          `${t.key}:${t.shortLabel}:${t.high ?? ''}:${t.low ?? ''}:${t.bias ?? 'neutral'}:${t.refSpotPrice ?? ''}`
      )
      .join(';')
    const entryKeyPart = entryList
      .map(
        (e) =>
          `${e.entryId}:${e.optionType}:${e.lots}:${e.triggerPrice}:${e.triggerDir}:${e.slPrice ?? ''}:${e.tpPrice ?? ''}`
      )
      .join(';')
    let vwap = 0
    if (showVwap && hasVolume(exchange)) {
      const bars = sortedRef.current,
        day = Math.floor((bars.at(-1)?.time || 0) / 86400)
      let vol = 0,
        total = 0
      for (let i = bars.length - 1; i >= 0 && Math.floor(bars[i].time / 86400) === day; i--) {
        const x = bars[i]
        if (x.volume > 0) {
          vol += x.volume
          total += ((x.high + x.low + x.close) / 3) * x.volume
        }
      }
      if (vol) vwap = Math.round((total / vol) * 100) / 100
    }
    const nextKey = `${vwap}:${netBreakEven}:${posEntry}:${posNetQty}:${posSl}:${posTarget}:${interactiveLevels}:${hasClearHandler}|${spotKeyPart}|${interactiveSpot}:${hasSpotClear}|${entryKeyPart}|${interactiveEntry}:${hasEntryClear}`
    if (appliedPriceKeyRef.current === nextKey) return
    appliedPriceKeyRef.current = nextKey

    for (const pl of priceLinesRef.current) {
      try {
        chart.removePrimitive?.(pl)
      } catch {
        /* ignore detached primitives */
      }
    }
    priceLinesRef.current = []
    lineByIdRef.current.clear()

    const isLongPos = posNetQty >= 0
    const added: IPrimitive[] = []
    if (vwap > 0)
      added.push(
        chart.addPriceLine({
          id: 'desk-vwap',
          price: vwap,
          badge: 'VWAP ≈',
          color: '#64cbf0',
          lineStyle: 'dashed',
          lineWidth: 1,
        })
      )
    if (netBreakEven && posNetQty > 0 && posEntry > 0)
      added.push(
        chart.addPriceLine({
          id: 'desk-be',
          price: netBreakEven,
          badge: 'Est BE',
          color: '#d3bbff',
          lineStyle: 'dotted',
          lineWidth: 1,
        })
      )
    if (posNetQty !== 0 && Number.isFinite(posEntry) && posEntry > 0) {
      const isLong = posNetQty > 0
      const line = chart.addPriceLine({
        id: 'scalp-entry',
        price: posEntry,
        color: isLong ? '#10B981' : '#EF4444',
        badge: isLong ? 'LONG' : 'SHORT',
        qty: Math.abs(posNetQty),
        lineStyle: 'solid',
        lineWidth: 1,
        ...(interactiveLevels ? { cursor: 'ns-resize' } : {}),
      })
      added.push(line)
      lineByIdRef.current.set('scalp-entry', line)
    }
    if (Number.isFinite(posSl) && posSl > 0 && posSl < 1e9) {
      const slLabel =
        posEntry > 0
          ? formatPtsDelta(optionPointsFromEntry(posSl, posEntry, isLongPos), decimalsForExchange)
          : undefined
      const line = chart.addPriceLine({
        id: 'scalp-sl',
        price: posSl,
        color: '#EF4444',
        badge: 'SL',
        ...(slLabel ? { leftLabel: slLabel } : {}),
        lineStyle: 'dashed',
        lineWidth: 1,
        ...(interactiveLevels ? { cursor: 'ns-resize' } : {}),
        ...(hasClearHandler ? { closeButton: true } : {}),
      })
      added.push(line)
      lineByIdRef.current.set('scalp-sl', line)
    }
    if (Number.isFinite(posTarget) && posTarget > 0 && posTarget < 1e9) {
      const tpLabel =
        posEntry > 0
          ? formatPtsDelta(
              optionPointsFromEntry(posTarget, posEntry, isLongPos),
              decimalsForExchange
            )
          : undefined
      const line = chart.addPriceLine({
        id: 'scalp-tgt',
        price: posTarget,
        color: '#4EDEA3',
        badge: 'TP',
        ...(tpLabel ? { leftLabel: tpLabel } : {}),
        lineStyle: 'dotted',
        lineWidth: 1,
        ...(interactiveLevels ? { cursor: 'ns-resize' } : {}),
        ...(hasClearHandler ? { closeButton: true } : {}),
      })
      added.push(line)
      lineByIdRef.current.set('scalp-tgt', line)
    }
    for (const item of spotList) {
      const meta = spotTriggerMeta(item.bias ?? 'neutral')
      if (item.high != null && Number.isFinite(item.high) && item.high > 0) {
        const lineId = `scalp-idx::${item.key}::high`
        const line = chart.addPriceLine({
          id: lineId,
          price: item.high,
          color: meta.high.color,
          badge: meta.high.badge,
          leftLabel: spotTriggerLabel(item, item.high, lastLtpRef.current, decimalsForExchange),
          lineStyle: meta.high.lineStyle,
          lineWidth: 1,
          ...(interactiveSpot ? { cursor: 'ns-resize' } : {}),
          ...(hasSpotClear ? { closeButton: true } : {}),
        })
        added.push(line)
        lineByIdRef.current.set(lineId, line)
      }
      if (item.low != null && Number.isFinite(item.low) && item.low > 0) {
        const lineId = `scalp-idx::${item.key}::low`
        const line = chart.addPriceLine({
          id: lineId,
          price: item.low,
          color: meta.low.color,
          badge: meta.low.badge,
          leftLabel: spotTriggerLabel(item, item.low, lastLtpRef.current, decimalsForExchange),
          lineStyle: meta.low.lineStyle,
          lineWidth: 1,
          ...(interactiveSpot ? { cursor: 'ns-resize' } : {}),
          ...(hasSpotClear ? { closeButton: true } : {}),
        })
        added.push(line)
        lineByIdRef.current.set(lineId, line)
      }
    }
    for (const ent of entryList) {
      const dirSym = ent.triggerDir === 'above' ? '≥' : '≤'
      const legTag = `${ent.lots}L ATM ${ent.optionType}`
      const entId = `scalp-ent::${ent.entryId}::entry`
      const entLine = chart.addPriceLine({
        id: entId,
        price: ent.triggerPrice,
        color: '#38BDF8',
        badge: `BUY ${ent.optionType} ${dirSym}`,
        leftLabel: legTag,
        lineStyle: 'dashed',
        lineWidth: 1,
        ...(interactiveEntry ? { cursor: 'ns-resize' } : {}),
        ...(hasEntryClear ? { closeButton: true } : {}),
      })
      added.push(entLine)
      lineByIdRef.current.set(entId, entLine)

      if (ent.slPrice != null && Number.isFinite(ent.slPrice) && ent.slPrice > 0) {
        const slId = `scalp-ent::${ent.entryId}::sl`
        const slLine = chart.addPriceLine({
          id: slId,
          price: ent.slPrice,
          color: '#EF4444',
          badge: 'PRE SL',
          leftLabel: entryLegPtsLabel(ent, ent.slPrice, ent.triggerPrice, decimalsForExchange),
          lineStyle: 'dashed',
          lineWidth: 1,
          ...(interactiveEntry ? { cursor: 'ns-resize' } : {}),
          ...(hasEntryClear ? { closeButton: true } : {}),
        })
        added.push(slLine)
        lineByIdRef.current.set(slId, slLine)
      }
      if (ent.tpPrice != null && Number.isFinite(ent.tpPrice) && ent.tpPrice > 0) {
        const tpId = `scalp-ent::${ent.entryId}::tp`
        const tpLine = chart.addPriceLine({
          id: tpId,
          price: ent.tpPrice,
          color: '#4EDEA3',
          badge: 'PRE TP',
          leftLabel: entryLegPtsLabel(ent, ent.tpPrice, ent.triggerPrice, decimalsForExchange),
          lineStyle: 'dotted',
          lineWidth: 1,
          ...(interactiveEntry ? { cursor: 'ns-resize' } : {}),
          ...(hasEntryClear ? { closeButton: true } : {}),
        })
        added.push(tpLine)
        lineByIdRef.current.set(tpId, tpLine)
      }
    }
    priceLinesRef.current = added
  })

  // Update the forming candle (and its volume) from each live tick.
  // biome-ignore lint/correctness/useExhaustiveDependencies: volumeBar reads refs only
  useEffect(() => {
    const candle = candleRef.current
    const vol = volRef.current
    if (!candle || !vol || !readyRef.current || ltp == null || !Number.isFinite(ltp) || ltp <= 0)
      return

    const parsedUtc = parseTickEpochSec(ts)
    const nowUtc = Math.floor(Date.now() / 1000)
    const sec = intervalSecRef.current
    // Guard against lagged LTT / skewed broker timestamps so live LTP ticks
    // still update the active forming bar instead of silently freezing.
    const epochUtc = Math.abs(parsedUtc - nowUtc) > 120 ? nowUtc : parsedUtc
    const wallBucket = Math.floor((epochUtc + IST_OFFSET) / sec) * sec
    const cur = currentBucketRef.current
    const bucket = cur != null && wallBucket < cur && nowUtc + IST_OFFSET >= cur ? cur : wallBucket

    let bar: Candle
    let isNew = false
    if (cur == null || bucket > cur) {
      isNew = true
      barStartVolRef.current = tickVol
      bar = { time: bucket, open: ltp, high: ltp, low: ltp, close: ltp, volume: 0 }
      currentBucketRef.current = bucket
    } else if (bucket === cur) {
      const prev = candlesRef.current.get(bucket)
      if (barStartVolRef.current == null && tickVol != null) {
        barStartVolRef.current = Math.max(0, tickVol - (prev?.volume ?? 0))
      }
      const v =
        tickVol != null && barStartVolRef.current != null
          ? Math.max(0, tickVol - barStartVolRef.current)
          : (prev?.volume ?? 0)
      bar = prev
        ? {
            time: bucket,
            open: prev.open,
            high: Math.max(prev.high, ltp),
            low: Math.min(prev.low, ltp),
            close: ltp,
            volume: v,
          }
        : { time: bucket, open: ltp, high: ltp, low: ltp, close: ltp, volume: v }
    } else {
      return // stale tick older than the current bar
    }

    candlesRef.current.set(bucket, bar)
    const arr = sortedRef.current
    if (isNew) {
      arr.push(bar)
      idxByTimeRef.current.set(bucket, arr.length - 1)
    } else if (arr.length) {
      arr[arr.length - 1] = bar
    }

    studyLayer.minutes?.tick(epochUtc + IST_OFFSET,ltp,tickVol)
    studyLayer.tick()
    candle.update(toBar(bar))
    vol.update(volumeBar(bar, arr[arr.length - 2]?.close))
    renderLegendRef.current()
    // Keep Spot SL/TP distance-from-LTP labels fresh when entered on premium directly.
    const meta = dragMetaRef.current
    if (meta.spotTriggers.length > 0) {
      const dragId = draggingRef.current?.id
      for (const item of meta.spotTriggers) {
        if (item.refSpotPrice && item.refSpotPrice > 0) continue
        if (item.high != null && Number.isFinite(item.high) && item.high > 0) {
          const hid = `scalp-idx::${item.key}::high`
          if (dragId !== hid) {
            const hl = lineByIdRef.current.get(hid)
            if (hl) {
              const txt = spotTriggerLabel(item, hl.price, ltp, meta.decimals)
              if (typeof hl.setLeftLabel === 'function') hl.setLeftLabel(txt)
              else hl.setOptions?.({ leftLabel: txt })
            }
          }
        }
        if (item.low != null && Number.isFinite(item.low) && item.low > 0) {
          const lid = `scalp-idx::${item.key}::low`
          if (dragId !== lid) {
            const ll = lineByIdRef.current.get(lid)
            if (ll) {
              const txt = spotTriggerLabel(item, ll.price, ltp, meta.decimals)
              if (typeof ll.setLeftLabel === 'function') ll.setLeftLabel(txt)
              else ll.setOptions?.({ leftLabel: txt })
            }
          }
        }
      }
    }
    // Clear the live-only "waiting for ticks" placeholder once a bar exists.
    setStatus((s) => (s ? '' : s))
  }, [ltp, ts, tickVol])

  if (!enabled) {
    return (
      <div
        className="flex h-full w-full items-center justify-center text-xs text-[#86948A]"
        style={{ backgroundColor: palette.background }}
      >
        {title ? `${title} — not selected` : 'No instrument'}
      </div>
    )
  }

  // The engine tracks its own container size, so there is no ResizeObserver
  // here; the absolute fill gives it a box with a real height to measure.
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ backgroundColor: palette.background }}
    >
      <div ref={containerRef} className="absolute inset-0" />
      <StudyControls
        symbol={symbol}
        exchange={exchange}
        interval={interval}
        scope={studyScope(exchange, symbol)}
        layer={studyLayer}
        bars={sortedRef}
      />
      {!hideLegend && (
        <div
          className={`pointer-events-none absolute z-10 ${compact ? 'left-2 top-1' : 'left-3 top-1.5'}`}
        >
          <div
            ref={legendRef}
            className={`font-medium text-[#DFE2EB] ${compact ? 'text-[11px]' : 'text-xs'}`}
          />
        </div>
      )}
      {status && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[#86948A]">
          {status}
        </div>
      )}
    </div>
  )
}

/** A model candle as the engine takes it: real UTC seconds, volume included. */
function toBar(k: Candle) {
  return {
    time: k.time - IST_OFFSET,
    open: k.open,
    high: k.high,
    low: k.low,
    close: k.close,
    volume: k.volume,
  }
}
