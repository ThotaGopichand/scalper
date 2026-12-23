import type { ScalpPositionLine } from '@/components/scalping/ScalpChart'
import type { SLState } from '@/hooks/useTrailingSL'
import type {
  ScalpingAction,
  ScalpingPositionRow,
  ScalpingProduct,
  SelectedLeg,
} from '@/types/scalping'

export interface PredefSLConfig {
  slOn: boolean
  slValue: string
  slUnit: 'PTS' | 'PCT'
  tgtOn: boolean
  tgtValue: string
  tgtUnit: 'PTS' | 'PCT'
  trailStep?: string
}

export function buildPredefinedSLState(params: {
  leg: SelectedLeg
  action: ScalpingAction
  quantity: number
  product: ScalpingProduct
  ltp: number
  cfg: PredefSLConfig
}): SLState | null {
  const { leg, action, quantity, product, ltp, cfg } = params
  if ((!cfg.slOn && !cfg.tgtOn) || !(ltp > 0)) return null
  const toPts = (val: string, unit: 'PTS' | 'PCT') => {
    const n = Number(val)
    if (!Number.isFinite(n) || n <= 0) return 0
    return unit === 'PCT' ? (ltp * n) / 100 : n
  }
  const slPts = cfg.slOn ? toPts(cfg.slValue, cfg.slUnit) : 0
  const tgtPts = cfg.tgtOn ? toPts(cfg.tgtValue, cfg.tgtUnit) : 0
  if (slPts <= 0 && tgtPts <= 0) return null

  const isBuy = action === 'BUY'
  const rawSl = slPts > 0 ? (isBuy ? ltp - slPts : ltp + slPts) : noSlValue(action)
  const initialSl = slPts > 0 ? Math.round(Math.max(0.05, rawSl) * 20) / 20 : noSlValue(action)
  const rawTgt = tgtPts > 0 ? (isBuy ? ltp + tgtPts : ltp - tgtPts) : 0
  const target = tgtPts > 0 ? Math.round(Math.max(0.05, rawTgt) * 20) / 20 : 0
  const rawTrail = Number(cfg.trailStep ?? '')
  const trailVal = slPts > 0 && Number.isFinite(rawTrail) && rawTrail > 0 ? rawTrail : 0

  return {
    symbol: leg.symbol,
    exchange: leg.exchange,
    product,
    side: action,
    entry: ltp,
    quantity,
    initialSl,
    trailingEnabled: trailVal > 0,
    trailingStep: trailVal,
    highestPrice: ltp,
    lowestPrice: ltp,
    currentSl: initialSl,
    target,
    active: true,
  }
}

export const NO_SHORT_SL_SENTINEL = 1_000_000_000

export function hasRealSl(sl?: number): boolean {
  return sl != null && Number.isFinite(sl) && sl > 0 && sl < NO_SHORT_SL_SENTINEL
}

export function noSlValue(side: ScalpingAction): number {
  return side === 'BUY' ? 0 : NO_SHORT_SL_SENTINEL
}

export function formatSLBadge(sl?: SLState, decimals = 1): string {
  if (!sl) return 'SL'
  if (hasRealSl(sl.currentSl)) return `SL ${sl.currentSl.toFixed(decimals)}`
  if (sl.target > 0) return `TP ${sl.target.toFixed(decimals)}`
  return 'SL'
}

export function toPositionLine(
  pos: ScalpingPositionRow | undefined,
  sl: SLState | undefined,
  tickSize?: number
): ScalpPositionLine | null {
  if (!pos || pos.netQty === 0) return null
  return {
    entryPrice: pos.avgPrice,
    netQty: pos.netQty,
    sl: hasRealSl(sl?.currentSl) ? sl?.currentSl : undefined,
    target: sl?.target && sl.target > 0 ? sl.target : undefined,
    tickSize: tickSize && tickSize > 0 ? tickSize : undefined,
  }
}

export function buildUpdatedSLFromDrag(params: {
  leg: SelectedLeg
  pos: ScalpingPositionRow
  existing?: SLState
  patch: { sl?: number; target?: number }
  ltp?: number
}): SLState {
  const { leg, pos, existing, patch, ltp } = params
  const side: ScalpingAction = pos.netQty < 0 ? 'SELL' : 'BUY'
  const entry = pos.avgPrice > 0 ? pos.avgPrice : (existing?.entry ?? ltp ?? 0)
  const quantity = Math.abs(pos.netQty)
  const dragLtp = ltp && ltp > 0 ? ltp : entry
  const refHigh =
    patch.sl !== undefined
      ? Math.max(entry, dragLtp)
      : (existing?.highestPrice ?? Math.max(entry, dragLtp))
  const refLow =
    patch.sl !== undefined
      ? entry > 0
        ? Math.min(entry, dragLtp)
        : dragLtp
      : (existing?.lowestPrice ?? (entry > 0 ? Math.min(entry, dragLtp) : dragLtp))

  const nextSl = patch.sl !== undefined ? patch.sl : (existing?.currentSl ?? noSlValue(side))
  const nextInitialSl =
    patch.sl !== undefined
      ? existing && hasRealSl(existing.initialSl)
        ? existing.initialSl
        : patch.sl
      : (existing?.initialSl ?? noSlValue(side))
  const nextTarget = patch.target !== undefined ? patch.target : (existing?.target ?? 0)

  return {
    symbol: leg.symbol,
    exchange: leg.exchange,
    product: pos.product,
    side,
    entry,
    quantity,
    initialSl: nextInitialSl,
    trailingEnabled: existing?.trailingEnabled ?? false,
    trailingStep: existing?.trailingStep ?? 0,
    highestPrice: refHigh,
    lowestPrice: refLow,
    currentSl: nextSl,
    target: nextTarget,
    active: true,
  }
}

export function clearLevelFromSL(
  existing: SLState,
  which: 'sl' | 'target'
): { action: 'update'; next: SLState } | { action: 'delete' } {
  if (which === 'sl') {
    if (existing.target > 0) {
      const sentinel = noSlValue(existing.side)
      return {
        action: 'update',
        next: {
          ...existing,
          initialSl: sentinel,
          currentSl: sentinel,
          trailingEnabled: false,
          trailingStep: 0,
        },
      }
    }
    return { action: 'delete' }
  }
  if (hasRealSl(existing.currentSl)) {
    return { action: 'update', next: { ...existing, target: 0 } }
  }
  return { action: 'delete' }
}

export type SpotBias = 'bullish' | 'bearish' | 'neutral'

/**
 * Infers directional exposure relative to the underlying index spot price
 * from currently open positions:
 * - Long CE or Short PE -> bullish (above spot = TP, below spot = SL)
 * - Long PE or Short CE -> bearish (above spot = SL, below spot = TP)
 * - Mixed / hedged / none -> neutral
 */
export function inferSpotBias(rows: ScalpingPositionRow[]): SpotBias {
  let hasBullish = false
  let hasBearish = false
  for (const r of rows) {
    if (r.netQty === 0) continue
    const sym = r.symbol.toUpperCase()
    const bullish = sym.endsWith('PE') ? r.netQty < 0 : r.netQty > 0
    if (bullish) hasBullish = true
    else hasBearish = true
    if (hasBullish && hasBearish) return 'neutral'
  }
  if (hasBullish) return 'bullish'
  if (hasBearish) return 'bearish'
  return 'neutral'
}

export function inferPositionSpotBias(
  row: Pick<ScalpingPositionRow, 'symbol' | 'netQty'>
): SpotBias {
  if (row.netQty === 0) return 'neutral'
  const sym = row.symbol.toUpperCase()
  const bullish = sym.endsWith('PE') ? row.netQty < 0 : row.netQty > 0
  return bullish ? 'bullish' : 'bearish'
}

export function shortLegLabel(symbol: string): string {
  const clean = (symbol || '').trim().toUpperCase()
  const match = clean.match(/^[A-Z]+?\d{2}[A-Z]{3}\d{2}(\d+(?:\.\d+)?)(CE|PE)$/)
  if (match) return `${match[1]} ${match[2]}`
  return clean.slice(0, 14) || symbol
}

export function spotTriggerMeta(bias: SpotBias = 'neutral') {
  if (bias === 'bullish') {
    return {
      high: {
        badge: 'TP',
        label: 'Spot TP (Above ≥)',
        color: '#4EDEA3',
        lineStyle: 'dotted' as const,
        shortPrefix: 'TP ≥',
        kind: 'TP',
      },
      low: {
        badge: 'SL',
        label: 'Spot SL (Below ≤)',
        color: '#EF4444',
        lineStyle: 'dashed' as const,
        shortPrefix: 'SL ≤',
        kind: 'SL',
      },
    }
  }
  if (bias === 'bearish') {
    return {
      high: {
        badge: 'SL',
        label: 'Spot SL (Above ≥)',
        color: '#EF4444',
        lineStyle: 'dashed' as const,
        shortPrefix: 'SL ≥',
        kind: 'SL',
      },
      low: {
        badge: 'TP',
        label: 'Spot TP (Below ≤)',
        color: '#4EDEA3',
        lineStyle: 'dotted' as const,
        shortPrefix: 'TP ≤',
        kind: 'TP',
      },
    }
  }
  return {
    high: {
      badge: 'EXIT ≥',
      label: 'Exit All Above (Spot ≥)',
      color: '#4EDEA3',
      lineStyle: 'dashed' as const,
      shortPrefix: '≥',
      kind: 'Upper trigger',
    },
    low: {
      badge: 'EXIT ≤',
      label: 'Exit All Below (Spot ≤)',
      color: '#F59E0B',
      lineStyle: 'dashed' as const,
      shortPrefix: '≤',
      kind: 'Lower trigger',
    },
  }
}
