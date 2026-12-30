/**
 * useIndexTrigger — server-backed per-position Index / Underlying Spot Exit Triggers.
 *
 * Each open position (CE, PE, etc.) can place its own individual Spot SL / TP
 * on the index chart. Reaching either level exits ONLY that position leg and
 * cancels its option SL/TP (OCO); closing that leg cancels its index triggers.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import { useSocketContext } from '@/components/socket/SocketProvider'
import type { ScalpingAction, ScalpingIndexTrigger, ScalpingProduct } from '@/types/scalping'
import { showToast } from '@/utils/toast'
import { useOrderEventRefresh } from './useOrderEventRefresh'
import { slKey } from './useTrailingSL'

export interface IndexTriggerState {
  symbol: string // spot/index chart symbol (e.g. NIFTY)
  exchange: string // index exchange (NSE_INDEX | BSE_INDEX | ...)
  legSymbol: string // target position symbol
  legExchange: string
  legProduct: ScalpingProduct
  legSide: ScalpingAction
  highTarget: number | null
  lowStop: number | null
  entrySpotPrice?: number | null
}

export function indexTriggerKey(
  symbol: string,
  exchange: string,
  legSymbol: string,
  legExchange: string,
  legProduct: string
): string {
  return `${exchange.toUpperCase()}:${symbol.toUpperCase()}|${legExchange.toUpperCase()}:${legSymbol}:${legProduct.toUpperCase()}`
}

export function legTriggerId(legSymbol: string, legExchange: string, legProduct: string): string {
  return `${legExchange.toUpperCase()}|${legSymbol}|${legProduct.toUpperCase()}`
}

function fromBackend(row: ScalpingIndexTrigger): IndexTriggerState {
  return {
    symbol: row.symbol,
    exchange: row.exchange,
    legSymbol: row.leg_symbol,
    legExchange: row.leg_exchange,
    legProduct: row.leg_product,
    legSide: row.leg_side ?? 'BUY',
    highTarget: row.high_target != null && row.high_target > 0 ? row.high_target : null,
    lowStop: row.low_stop != null && row.low_stop > 0 ? row.low_stop : null,
    entrySpotPrice:
      row.entry_spot_price != null && row.entry_spot_price > 0 ? row.entry_spot_price : null,
  }
}

export function useIndexTrigger(reloadSignal?: unknown) {
  const [triggerMap, setTriggerMap] = useState<Record<string, IndexTriggerState>>({})
  const [syncStatus, mark] = useState<'pending' | 'unknown' | 'confirmed' | 'error'>('unknown')
  const saving = useRef(0)
  const triggerMapRef = useRef<Record<string, IndexTriggerState>>({})
  const lastSetAtRef = useRef<Record<string, number>>({})
  triggerMapRef.current = triggerMap
  const { socket } = useSocketContext()

  const loadTriggers = useCallback(() => {
    scalpingApi
      .getIndexTriggers()
      .then((resp) => {
        if (resp.status !== 'success') {
          mark('error')
          return
        }
        const next: Record<string, IndexTriggerState> = {}
        const now = Date.now()
        for (const r of resp.data) {
          if (!r.leg_symbol) continue
          const item = fromBackend(r)
          if (item.highTarget != null || item.lowStop != null) {
            const k = indexTriggerKey(
              item.symbol,
              item.exchange,
              item.legSymbol,
              item.legExchange,
              item.legProduct
            )
            next[k] = item
            if (!(k in lastSetAtRef.current)) {
              lastSetAtRef.current[k] = now
            }
          }
        }
        if (!saving.current) mark('confirmed')
        setTriggerMap(next)
      })
      .catch(() => {
        mark('error')
      })
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadSignal triggers mode reload intentionally
  useEffect(() => {
    loadTriggers()
  }, [loadTriggers, reloadSignal])

  useOrderEventRefresh(loadTriggers, {
    events: [
      'scalping_index_trigger_update',
      'order_event',
      'analyzer_update',
      'close_position_event',
    ],
    delay: 200,
  })

  useEffect(() => {
    if (!socket) return
    const onTriggerUpdate = (payload: {
      symbol?: string
      exchange?: string
      leg_symbol?: string
      leg_exchange?: string
      leg_product?: string
      cleared?: boolean
      activated?: boolean
      trigger?: ScalpingIndexTrigger | null
      reason?: string | null
      trigger_ltp?: number | null
    }) => {
      if (payload?.activated && payload.trigger && payload.trigger.leg_symbol) {
        const item = fromBackend(payload.trigger)
        if (item.highTarget != null || item.lowStop != null) {
          const key = indexTriggerKey(
            item.symbol,
            item.exchange,
            item.legSymbol,
            item.legExchange,
            item.legProduct
          )
          lastSetAtRef.current[key] = Date.now()
          setTriggerMap((prev) => ({ ...prev, [key]: item }))
        }
        return
      }
      if (!payload?.cleared || !payload.symbol || !payload.exchange) return
      if (payload.leg_symbol && payload.leg_exchange && payload.leg_product) {
        const key = indexTriggerKey(
          payload.symbol,
          payload.exchange,
          payload.leg_symbol,
          payload.leg_exchange,
          payload.leg_product
        )
        setTriggerMap((prev) => {
          if (!(key in prev)) return prev
          const next = { ...prev }
          delete next[key]
          return next
        })
        delete lastSetAtRef.current[key]
      } else {
        loadTriggers()
      }
      if (payload.reason) {
        const at = payload.trigger_ltp != null ? ` @ ${payload.trigger_ltp.toFixed(2)}` : ''
        const targetName = payload.leg_symbol || 'position'
        showToast.info(`${payload.symbol} hit trigger${at} — exited ${targetName}`, 'orders')
      }
    }
    socket.on('scalping_index_trigger_update', onTriggerUpdate)
    return () => {
      socket.off('scalping_index_trigger_update', onTriggerUpdate)
    }
  }, [socket, loadTriggers])

  const setIndexTrigger = useCallback(
    (state: IndexTriggerState) => {
      const key = indexTriggerKey(
        state.symbol,
        state.exchange,
        state.legSymbol,
        state.legExchange,
        state.legProduct
      )
      const hasAny =
        (state.highTarget != null && state.highTarget > 0) ||
        (state.lowStop != null && state.lowStop > 0)
      if (!hasAny) {
        setTriggerMap((prev) => {
          if (!(key in prev)) return prev
          const next = { ...prev }
          delete next[key]
          return next
        })
        delete lastSetAtRef.current[key]
        scalpingApi
          .deleteIndexTrigger(
            state.symbol,
            state.exchange,
            state.legSymbol,
            state.legExchange,
            state.legProduct
          )
          .catch(() => {})
        return
      }

      lastSetAtRef.current[key] = Date.now()
      saving.current += 1
      mark('pending')
      setTriggerMap((prev) => ({ ...prev, [key]: state }))
      scalpingApi
        .saveIndexTrigger({
          symbol: state.symbol,
          exchange: state.exchange,
          leg_symbol: state.legSymbol,
          leg_exchange: state.legExchange,
          leg_product: state.legProduct,
          leg_side: state.legSide,
          high_target: state.highTarget,
          low_stop: state.lowStop,
        })
        .then((resp) => {
          saving.current -= 1
          if (resp.status === 'success' && !saving.current) mark('confirmed')
          if (resp.status !== 'success') {
            mark('error')
            showToast.error(resp.message ?? 'Failed to save spot trigger', 'orders')
            loadTriggers()
          }
        })
        .catch(() => {
          saving.current = Math.max(0, saving.current - 1)
          mark('error')
          showToast.error('Failed to save spot trigger', 'orders')
          loadTriggers()
        })
    },
    [loadTriggers]
  )

  const clearIndexTrigger = useCallback(
    (
      symbol: string,
      exchange: string,
      legSymbol: string,
      legExchange: string,
      legProduct: string
    ) => {
      const key = indexTriggerKey(symbol, exchange, legSymbol, legExchange, legProduct)
      setTriggerMap((prev) => {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      delete lastSetAtRef.current[key]
      scalpingApi
        .deleteIndexTrigger(symbol, exchange, legSymbol, legExchange, legProduct)
        .catch(() => {})
    },
    []
  )

  const clearTriggersForLeg = useCallback(
    (legSymbol: string, legExchange: string, legProduct: string) => {
      const legK = slKey(legSymbol, legExchange, legProduct.toUpperCase())
      for (const trig of Object.values(triggerMapRef.current)) {
        if (slKey(trig.legSymbol, trig.legExchange, trig.legProduct) === legK) {
          clearIndexTrigger(
            trig.symbol,
            trig.exchange,
            trig.legSymbol,
            trig.legExchange,
            trig.legProduct
          )
        }
      }
    },
    [clearIndexTrigger]
  )

  const clearAllIndexTriggers = useCallback(() => {
    const entries = Object.values(triggerMapRef.current)
    if (!entries.length) return
    setTriggerMap({})
    lastSetAtRef.current = {}
    for (const trig of entries) {
      scalpingApi
        .deleteIndexTrigger(
          trig.symbol,
          trig.exchange,
          trig.legSymbol,
          trig.legExchange,
          trig.legProduct
        )
        .catch(() => {})
    }
  }, [])

  const pruneClosedTriggers = useCallback(
    (openKeys: Set<string>, posUpdatedAt = 0, graceMs = 15000) => {
      const now = Date.now()
      for (const [key, trig] of Object.entries(triggerMapRef.current)) {
        const legK = slKey(trig.legSymbol, trig.legExchange, (trig.legProduct || '').toUpperCase())
        if (openKeys.has(legK)) continue
        const setAt = lastSetAtRef.current[key] ?? 0
        if (posUpdatedAt > 0 && setAt > 0 && posUpdatedAt < setAt) continue
        if (now - setAt < graceMs) continue
        clearIndexTrigger(
          trig.symbol,
          trig.exchange,
          trig.legSymbol,
          trig.legExchange,
          trig.legProduct
        )
      }
    },
    [clearIndexTrigger]
  )

  return {
    syncStatus,
    triggerMap,
    setIndexTrigger,
    clearIndexTrigger,
    clearTriggersForLeg,
    clearAllIndexTriggers,
    pruneClosedTriggers,
  }
}
