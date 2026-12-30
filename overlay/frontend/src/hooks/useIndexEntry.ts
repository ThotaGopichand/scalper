import { sandboxExpired, expiredMessage } from '@/lib/scalpingExpiry'
/**
 * useIndexEntry — server-backed Spot Auto-Entry Lines (BUY ATM CE / PE).
 *
 * Places pending Entry + optional Pre-SL + Pre-TP lines on the index chart.
 * Evaluated 100% server-side in ScalpingRiskMonitor; once Spot crosses the
 * Entry level, buys ATM CE/PE and promotes Pre-SL/TP into live Spot Triggers.
 */
import { useCallback, useEffect, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import { useSocketContext } from '@/components/socket/SocketProvider'
import type { OptionType, ScalpingIndexEntry, ScalpingProduct } from '@/types/scalping'
import { showToast } from '@/utils/toast'
import { useOrderEventRefresh } from './useOrderEventRefresh'

export interface IndexEntryState {
  entryId: string
  symbol: string
  exchange: string
  foExchange: string
  expiry: string
  optionType: OptionType
  product: ScalpingProduct
  lots: number
  triggerPrice: number
  triggerDir: 'above' | 'below'
  slPrice: number | null
  tpPrice: number | null
}

function fromBackend(r: ScalpingIndexEntry): IndexEntryState {
  return {
    entryId: r.entry_id,
    symbol: r.symbol,
    exchange: r.exchange,
    foExchange: r.fo_exchange,
    expiry: r.expiry,
    optionType: r.option_type,
    product: r.product,
    lots: r.lots,
    triggerPrice: r.trigger_price,
    triggerDir: r.trigger_dir,
    slPrice: r.sl_price != null && r.sl_price > 0 ? r.sl_price : null,
    tpPrice: r.tp_price != null && r.tp_price > 0 ? r.tp_price : null,
  }
}

export function useIndexEntry(reloadSignal?: unknown) {
  const [entryMap, setEntryMap] = useState<Record<string, IndexEntryState>>({})
  const { socket } = useSocketContext()

  const loadEntries = useCallback(() => {
    scalpingApi
      .getIndexEntries()
      .then((resp) => {
        if (resp.status !== 'success') return
        const next: Record<string, IndexEntryState> = {}
        for (const r of resp.data) {
          if (!r.entry_id) continue
          next[r.entry_id] = fromBackend(r)
        }
        setEntryMap(next)
      })
      .catch(() => {
        /* transient load error — next event refreshes */
      })
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadSignal triggers mode reload intentionally
  useEffect(() => {
    loadEntries()
  }, [loadEntries, reloadSignal])

  useOrderEventRefresh(loadEntries, {
    events: ['scalping_index_entry_update', 'order_event', 'analyzer_update'],
    delay: 200,
  })

  useEffect(() => {
    if (!socket) return
    const onEntryUpdate = (payload: {
      entry_id?: string
      symbol?: string
      option_type?: string
      cleared?: boolean
      executed?: boolean
      trigger_ltp?: number | null
      leg_symbol?: string | null
      error?: string | null
    }) => {
      if (!payload?.cleared || !payload.entry_id) return
      const id = payload.entry_id
      setEntryMap((prev) => {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
      if (payload.executed) {
        const at = payload.trigger_ltp != null ? ` @ ${payload.trigger_ltp.toFixed(2)}` : ''
        showToast.success(
          `${payload.symbol ?? 'Spot'} hit${at} → Bought ${payload.leg_symbol ?? payload.option_type}`,
          'orders'
        )
      } else if (payload.error) {
        showToast.error(`Spot auto-entry failed: ${payload.error}`, 'orders')
      }
    }
    socket.on('scalping_index_entry_update', onEntryUpdate)
    return () => {
      socket.off('scalping_index_entry_update', onEntryUpdate)
    }
  }, [socket])

  const saveIndexEntry = useCallback(
    (entry: IndexEntryState) => {
      if (sandboxExpired(reloadSignal, entry.foExchange, entry.expiry)) {
        showToast.error(expiredMessage, 'orders')
        return
      }
      setEntryMap((prev) => ({ ...prev, [entry.entryId]: entry }))
      scalpingApi
        .saveIndexEntry({
          entry_id: entry.entryId,
          symbol: entry.symbol,
          exchange: entry.exchange,
          fo_exchange: entry.foExchange,
          expiry: entry.expiry,
          option_type: entry.optionType,
          product: entry.product,
          lots: entry.lots,
          trigger_price: entry.triggerPrice,
          trigger_dir: entry.triggerDir,
          sl_price: entry.slPrice,
          tp_price: entry.tpPrice,
        })
        .then((resp) => {
          if (resp.status !== 'success') {
            showToast.error(resp.message ?? 'Failed to save spot entry', 'orders')
            loadEntries()
          }
        })
        .catch(() => {
          showToast.error('Failed to save spot entry', 'orders')
          loadEntries()
        })
    },
    [loadEntries, reloadSignal]
  )

  const deleteIndexEntry = useCallback((entryId: string) => {
    setEntryMap((prev) => {
      if (!(entryId in prev)) return prev
      const next = { ...prev }
      delete next[entryId]
      return next
    })
    scalpingApi.deleteIndexEntry(entryId).catch(() => {})
  }, [])

  return { entryMap, saveIndexEntry, deleteIndexEntry }
}
