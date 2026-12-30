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
import { useCallback, useEffect, useRef, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import { useSocketContext } from '@/components/socket/SocketProvider'
import type { ScalpingAction, ScalpingProduct, ScalpingSLState, StopExit } from '@/types/scalping'
import { showToast } from '@/utils/toast'
import { useOrderEventRefresh } from './useOrderEventRefresh'

const PERSIST_THROTTLE_MS = 2000

export interface SLState {
  exit?: StopExit | null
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

export function fromBackend(s: ScalpingSLState): SLState {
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
    exit: s.exit_state ? { state: s.exit_state, message: s.exit_message ?? '' } : null,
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
export function useTrailingSL(reloadSignal?: unknown) {
  const [slMap, setSlMap] = useState<Record<string, SLState>>({})
  const slMapRef = useRef<Record<string, SLState>>({})
  const lastPersistRef = useRef<Record<string, number>>({})
  const lastSetAtRef = useRef<Record<string, number>>({})
  slMapRef.current = slMap

  const warnedRef = useRef(false)
  // Load active SL states for display. Fully event-driven — refreshed when the
  // server-side risk monitor pushes a 'scalping_sl_update' (trail/clear) or on
  // any order event (e.g. the monitor's auto-exit). No polling interval.
  const loadStates = useCallback(() => {
    scalpingApi
      .getSLStates()
      .then((resp) => {
        if (resp.status !== 'success') return
        const restored: Record<string, SLState> = {}
        for (const s of resp.data) {
          restored[slKey(s.symbol, s.exchange, s.product)] = fromBackend(s)
        }
        setSlMap(restored)
      })
      .catch(() => {
        if (!warnedRef.current) {
          warnedRef.current = true
          showToast.error('Failed to load active stop-losses — verify manually', 'orders')
        }
      })
  }, [])

  // Reload on mount and whenever the reload signal (trading mode) changes.
  // reloadSignal is a deliberate re-run trigger (not used inside the effect).
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadSignal is an intentional refresh trigger
  useEffect(() => {
    loadStates()
  }, [loadStates, reloadSignal])

  useOrderEventRefresh(loadStates, {
    events: ['order_event', 'analyzer_update', 'close_position_event'],
    delay: 200,
  })

  // Patch live server-side SL trailing updates/clears in memory from Socket.IO
  // so the chart SL line updates immediately without an extra HTTP GET round-trip.
  const socketCtx = useSocketContext()
  const socket = socketCtx?.socket
  useEffect(() => {
    if (!socket) return
    const onSlUpdate = (payload: {
      symbol?: string
      exchange?: string
      product?: string
      cleared?: boolean
      current_sl?: number | null
      target?: number | null
      highest_price?: number | null
      lowest_price?: number | null
    }) => {
      if (!payload?.symbol || !payload?.exchange || !payload?.product) return
      const key = slKey(payload.symbol, payload.exchange, payload.product)
      if (payload.cleared) {
        setSlMap((prev) => {
          if (!(key in prev)) return prev
          const next = { ...prev }
          delete next[key]
          return next
        })
        return
      }
      if (!slMapRef.current[key]) {
        loadStates()
        return
      }
      setSlMap((prev) => {
        const cur = prev[key]
        if (!cur) return prev
        return {
          ...prev,
          [key]: {
            ...cur,
            currentSl: payload.current_sl ?? cur.currentSl,
            target: payload.target ?? cur.target,
            highestPrice: payload.highest_price ?? cur.highestPrice,
            lowestPrice: payload.lowest_price ?? cur.lowestPrice,
          },
        }
      })
    }
    socket.on('scalping_sl_update', onSlUpdate)
    return () => {
      socket.off('scalping_sl_update', onSlUpdate)
    }
  }, [socket, loadStates])

  const persist = useCallback((sl: SLState, force = false) => {
    const key = slKey(sl.symbol, sl.exchange, sl.product)
    const now = Date.now()
    if (!force && now - (lastPersistRef.current[key] ?? 0) < PERSIST_THROTTLE_MS) return
    lastPersistRef.current[key] = now
    scalpingApi.saveSL(toBackend(sl)).catch(() => {})
  }, [])

  // Save SL config. The server-side monitor enforces it on the next poll; we
  // also reflect it locally immediately for a responsive UI.
  const setSL = useCallback(
    (sl: SLState) => {
      const key = slKey(sl.symbol, sl.exchange, sl.product)
      lastSetAtRef.current[key] = Date.now()
      setSlMap((prev) => ({ ...prev, [key]: sl }))
      persist(sl, true)
    },
    [persist]
  )

  const clearSL = useCallback((symbol: string, exchange: string, product: string) => {
    const key = slKey(symbol, exchange, product)
    setSlMap((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    delete lastPersistRef.current[key]
    delete lastSetAtRef.current[key]
    scalpingApi.deleteSL(symbol, exchange, product).catch(() => {})
  }, [])

  const pruneClosedSLs = useCallback(
    (openKeys: Set<string>, graceMs = 4000) => {
      const now = Date.now()
      for (const [key, sl] of Object.entries(slMapRef.current)) {
        if (openKeys.has(key)) continue
        if (now - (lastSetAtRef.current[key] ?? 0) < graceMs) continue
        clearSL(sl.symbol, sl.exchange, sl.product)
      }
    },
    [clearSL]
  )

  return { slMap, setSL, clearSL, pruneClosedSLs }
}
