/**
 * useTrailingSL — stop-loss / target / trailing-SL CONFIG + DISPLAY for the scalping terminal.
 *
 * The actual engine that watches ticks, trails the stop, and fires exits now runs
 * SERVER-SIDE (services/scalping_risk_monitor_service.py) so it keeps working even
 * after the user navigates away from /scalping or closes the browser. This hook is
 * therefore deliberately NOT an executor — it only:
 *  - loads the active SL states for display (position book SL/TP/TSL columns), and
 *    polls them so server-side trailing updates + auto-clears are reflected live;
 *  - persists SL config (setSL) / clears it (clearSL) to the backend, which the
 *    server monitor then enforces.
 *
 * This split removes the double-exit risk of having both a browser engine and a
 * server engine firing. `evaluateTrail` is kept exported (unit tests + the server
 * port mirror its logic). Long legs (BUY) trail with the stop below price; short
 * legs (SELL) mirror it.
 */
import { useCallback } from 'react'
import { scalpingApi } from '@/api/scalping'
import type { ScalpingAction, ScalpingProduct, ScalpingSLState } from '@/types/scalping'
import { useConfirmedRules } from './useConfirmedRules'

export interface SLState {
  symbol: string
  exchange: string
  product: ScalpingProduct
  side: ScalpingAction
  entry: number
  quantity: number
  initialSl: number
  trailingEnabled: boolean
  trailingStep: number
  highestPrice: number
  lowestPrice: number
  currentSl: number
  target: number // take-profit price (0 = no target)
  active: boolean
}

// Keyed by exchange:symbol:product to match the DB uniqueness
// (database/scalping_db.py UniqueConstraint) and avoid MIS/NRML collisions.
export function slKey(symbol: string, exchange: string, product: string): string {
  return `${exchange}:${symbol}:${product}`
}

// Find the active SL for a specific leg + product (matches the DB scoping, so an
// MIS and an NRML SL on the same strike are never confused).
export function findLegSL(
  slMap: Record<string, SLState>,
  symbol: string,
  exchange: string,
  product: string
): SLState | undefined {
  return slMap[slKey(symbol, exchange, product)]
}

function fromBackend(s: ScalpingSLState): SLState {
  const entry = s.entry_price ?? 0
  return {
    symbol: s.symbol,
    exchange: s.exchange,
    product: s.product,
    side: s.side,
    entry,
    quantity: s.quantity ?? 0,
    initialSl: s.initial_sl ?? entry,
    trailingEnabled: s.trailing_enabled ?? false,
    trailingStep: s.trailing_step ?? 0,
    highestPrice: s.highest_price ?? entry,
    lowestPrice: s.lowest_price ?? entry,
    currentSl: s.current_sl ?? s.initial_sl ?? entry,
    target: s.target ?? 0,
    active: s.is_active ?? true,
  }
}

function toBackend(
  s: SLState
): Partial<ScalpingSLState> & Pick<ScalpingSLState, 'symbol' | 'exchange' | 'product'> {
  return {
    symbol: s.symbol,
    exchange: s.exchange,
    product: s.product,
    side: s.side,
    entry_price: s.entry,
    quantity: s.quantity,
    initial_sl: s.initialSl,
    trailing_enabled: s.trailingEnabled,
    trailing_step: s.trailingStep,
    highest_price: s.highestPrice,
    lowest_price: s.lowestPrice,
    current_sl: s.currentSl,
    target: s.target,
    is_active: s.active,
  }
}

/**
 * Pure trail evaluation. For a long (BUY) leg the stop sits below price and only
 * rises; for a short (SELL) leg it sits above price and only falls.
 * Returns the updated state and whether the stop was breached by this tick.
 */
export function evaluateTrail(
  sl: SLState,
  ltp: number
): { next: SLState; breached: boolean; reason: 'sl' | 'target' | null } {
  let currentSl = sl.currentSl
  const hasRealSl = Number.isFinite(currentSl) && currentSl > 0 && currentSl < 1_000_000_000

  if (sl.side === 'SELL') {
    const rawAnchor = sl.lowestPrice != null && sl.lowestPrice > 0 ? sl.lowestPrice : sl.entry
    let lowest = sl.entry > 0 && rawAnchor > sl.entry ? sl.entry : rawAnchor
    if (hasRealSl && ltp >= currentSl) {
      return {
        next: { ...sl, lowestPrice: lowest, currentSl },
        breached: true,
        reason: 'sl',
      }
    }
    if (sl.target > 0 && ltp <= sl.target) {
      return {
        next: { ...sl, lowestPrice: lowest, currentSl },
        breached: true,
        reason: 'target',
      }
    }
    if (
      sl.trailingEnabled &&
      sl.trailingStep > 0 &&
      hasRealSl &&
      lowest > 0 &&
      lowest - ltp >= sl.trailingStep - 1e-9
    ) {
      const steps = Math.floor((lowest - ltp + 1e-9) / sl.trailingStep)
      if (steps >= 1) {
        currentSl = Math.round(Math.max(0.05, currentSl - steps * sl.trailingStep) * 10000) / 10000
        lowest = Math.round((lowest - steps * sl.trailingStep) * 10000) / 10000
      }
    }
    return {
      next: { ...sl, lowestPrice: lowest, currentSl },
      breached: false,
      reason: null,
    }
  }

  // Long leg (BUY)
  const rawAnchor = sl.highestPrice != null && sl.highestPrice > 0 ? sl.highestPrice : sl.entry
  let highest = sl.entry > 0 && rawAnchor < sl.entry ? sl.entry : rawAnchor
  if (hasRealSl && ltp <= currentSl) {
    return {
      next: { ...sl, highestPrice: highest, currentSl },
      breached: true,
      reason: 'sl',
    }
  }
  if (sl.target > 0 && ltp >= sl.target) {
    return {
      next: { ...sl, highestPrice: highest, currentSl },
      breached: true,
      reason: 'target',
    }
  }
  if (
    sl.trailingEnabled &&
    sl.trailingStep > 0 &&
    hasRealSl &&
    highest > 0 &&
    ltp - highest >= sl.trailingStep - 1e-9
  ) {
    const steps = Math.floor((ltp - highest + 1e-9) / sl.trailingStep)
    if (steps >= 1) {
      currentSl = Math.round((currentSl + steps * sl.trailingStep) * 10000) / 10000
      highest = Math.round((highest + steps * sl.trailingStep) * 10000) / 10000
    }
  }
  return {
    next: { ...sl, highestPrice: highest, currentSl },
    breached: false,
    reason: null,
  }
}

// `reloadSignal` (e.g. the app's Analyze/Live mode) re-loads the SL states when
// it changes, so the displayed SLs match the active trading mode.

async function readStops() {
  const res = await scalpingApi.getSLStates()
  if (res.status !== 'success') throw new Error()
  return Object.fromEntries(
    res.data.map((s) => [slKey(s.symbol, s.exchange, s.product), fromBackend(s)])
  )
}

export function useTrailingSL(mode?: unknown) {
  const {
    records: slMap,
    write,
    pending,
    warning,
    reload,
  } = useConfirmedRules<SLState>(mode, readStops, 'Stop')
  const setSL = useCallback(
    (sl: SLState) =>
      write(slKey(sl.symbol, sl.exchange, sl.product), () => scalpingApi.saveSL(toBackend(sl))),
    [write]
  )
  const clearSL = useCallback(
    (symbol: string, exchange: string, product: string) =>
      write(
        slKey(symbol, exchange, product),
        () => scalpingApi.deleteSL(symbol, exchange, product),
        true
      ),
    [write]
  )
  return { slMap, setSL, clearSL, pending, warning, reload }
}
