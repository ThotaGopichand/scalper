/**
 * useIndexEntry — server-backed Spot Auto-Entry Lines (BUY ATM CE / PE).
 *
 * Places pending Entry + optional Pre-SL + Pre-TP lines on the index chart.
 * Evaluated 100% server-side in ScalpingRiskMonitor; once Spot crosses the
 * Entry level, buys ATM CE/PE and promotes Pre-SL/TP into live Spot Triggers.
 */
import { useCallback, useEffect } from 'react'
import { scalpingApi } from '@/api/scalping'
import { useSocketContext } from '@/components/socket/SocketProvider'
import type { OptionType, ScalpingIndexEntry, ScalpingProduct } from '@/types/scalping'
import { showToast } from '@/utils/toast'
import { useConfirmedRules } from './useConfirmedRules'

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

async function readEntries() {
  const res = await scalpingApi.getIndexEntries()
  if (res.status !== 'success') throw new Error()
  return Object.fromEntries(res.data.map((row) => [row.entry_id, fromBackend(row)]))
}

export function useIndexEntry(mode?: unknown) {
  const {
    records: entryMap,
    write,
    warning,
    pending,
    reload,
    setWarning,
  } = useConfirmedRules<IndexEntryState>(mode, readEntries, 'Auto-entry')
  const { socket } = useSocketContext()
  useEffect(() => {
    if (!socket) return
    const update = (p: {
      mode?: string
      error?: string
      executed?: boolean
      leg_symbol?: string
    }) => {
      if (p.mode && p.mode !== (mode === 'analyzer' ? 'analyze' : 'live')) return
      if (p.error) {
        setWarning(p.error)
        showToast.error(p.error, 'orders')
      } else if (p.executed) showToast.success('Auto-entry filled · ' + p.leg_symbol, 'orders')
    }
    socket.on('scalping_index_entry_update', update)
    return () => {
      socket.off('scalping_index_entry_update', update)
    }
  }, [socket, mode, setWarning])
  const saveIndexEntry = useCallback(
    (e: IndexEntryState) =>
      write(e.entryId, () =>
        scalpingApi.saveIndexEntry({
          entry_id: e.entryId,
          symbol: e.symbol,
          exchange: e.exchange,
          fo_exchange: e.foExchange,
          expiry: e.expiry,
          option_type: e.optionType,
          product: e.product,
          lots: e.lots,
          trigger_price: e.triggerPrice,
          trigger_dir: e.triggerDir,
          sl_price: e.slPrice,
          tp_price: e.tpPrice,
        })
      ),
    [write]
  )
  const deleteIndexEntry = useCallback(
    (id: string) => write(id, () => scalpingApi.deleteIndexEntry(id), true),
    [write]
  )
  return { entryMap, saveIndexEntry, deleteIndexEntry, pending, warning, reload }
}
