/**
 * useIndexTrigger — server-backed per-position Index / Underlying Spot Exit Triggers.
 *
 * Each open position (CE, PE, etc.) can place its own individual Spot SL / TP
 * on the index chart. Reaching either level exits ONLY that position leg and
 * cancels its option SL/TP (OCO); closing that leg cancels its index triggers.
 */
import { useCallback } from 'react'
import { scalpingApi } from '@/api/scalping'
import type { ScalpingAction, ScalpingIndexTrigger, ScalpingProduct } from '@/types/scalping'
import { useConfirmedRules } from './useConfirmedRules'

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

async function readTriggers() {
  const res = await scalpingApi.getIndexTriggers()
  if (res.status !== 'success') throw new Error()
  return Object.fromEntries(
    res.data.map((t) => [
      indexTriggerKey(t.symbol, t.exchange, t.leg_symbol, t.leg_exchange, t.leg_product),
      fromBackend(t),
    ])
  )
}

export function useIndexTrigger(mode?: unknown) {
  const {
    records: triggerMap,
    write,
    warning,
    pending,
    reload,
  } = useConfirmedRules<IndexTriggerState>(mode, readTriggers, 'Spot trigger')
  const clearIndexTrigger = useCallback(
    (
      symbol: string,
      exchange: string,
      legSymbol: string,
      legExchange: string,
      legProduct: string
    ) =>
      write(
        indexTriggerKey(symbol, exchange, legSymbol, legExchange, legProduct),
        () => scalpingApi.deleteIndexTrigger(symbol, exchange, legSymbol, legExchange, legProduct),
        true
      ),
    [write]
  )
  const setIndexTrigger = useCallback(
    (s: IndexTriggerState) => {
      if (!s.highTarget && !s.lowStop)
        return clearIndexTrigger(s.symbol, s.exchange, s.legSymbol, s.legExchange, s.legProduct)
      return write(
        indexTriggerKey(s.symbol, s.exchange, s.legSymbol, s.legExchange, s.legProduct),
        () =>
          scalpingApi.saveIndexTrigger({
            symbol: s.symbol,
            exchange: s.exchange,
            leg_symbol: s.legSymbol,
            leg_exchange: s.legExchange,
            leg_product: s.legProduct,
            leg_side: s.legSide,
            high_target: s.highTarget,
            low_stop: s.lowStop,
          })
      )
    },
    [write, clearIndexTrigger]
  )
  return { triggerMap, setIndexTrigger, clearIndexTrigger, warning, pending, reload }
}
