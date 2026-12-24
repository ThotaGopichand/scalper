/**
 * Shared React hook for server-enforced daily risk guard state & live lock updates.
 * Used identically by both Desktop (/scalping) and Mobile (/m).
 */
import { useCallback, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { scalpingApi } from '@/api/scalping'
import { useSocketContext } from '@/components/socket/SocketProvider'
import { useOrderEventRefresh } from '@/hooks/useOrderEventRefresh'
import type { ScalpingRiskGuardState } from '@/types/scalping'

export const RISK_GUARD_QUERY_KEY = ['scalping', 'risk_guard'] as const

const RISK_EVENTS = [
  'order_event',
  'analyzer_update',
  'close_position_event',
  'scalping_sl_update',
  'scalping_index_trigger_update',
  'scalping_index_entry_update',
  'scalping_risk_lock_update',
] as const

export function useScalpingRiskGuard(appMode?: string) {
  const qc = useQueryClient()
  const { socket } = useSocketContext()
  const query = useQuery({
    queryKey: [...RISK_GUARD_QUERY_KEY, appMode ?? 'default'],
    queryFn: async () => {
      const resp = await scalpingApi.getRiskGuard()
      if (
        resp.status !== 'success' ||
        resp.data?.mode !== (appMode === 'analyzer' ? 'analyze' : 'live')
      )
        throw new Error('Risk state unavailable')
      return resp.data
    },
    staleTime: 3000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })

  const refreshRiskGuard = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: RISK_GUARD_QUERY_KEY })
  }, [qc])

  useOrderEventRefresh(refreshRiskGuard, {
    events: [...RISK_EVENTS],
    delay: 250,
  })

  useEffect(() => {
    if (!socket) return
    const onLockUpdate = (payload: unknown) => {
      const next = payload as ScalpingRiskGuardState | undefined
      if (!next || typeof next.is_locked !== 'boolean') return
      if (next.mode !== (appMode === 'analyzer' ? 'analyze' : 'live')) return
      qc.setQueryData<ScalpingRiskGuardState>(
        [...RISK_GUARD_QUERY_KEY, appMode ?? 'default'],
        (prev) => (prev ? { ...prev, ...next } : undefined)
      )
      void qc.invalidateQueries({ queryKey: RISK_GUARD_QUERY_KEY })
    }
    socket.on('scalping_risk_lock_update', onLockUpdate)
    return () => {
      socket.off('scalping_risk_lock_update', onLockUpdate)
    }
  }, [socket, appMode, qc])

  const riskGuard = query.data ?? null

  const unavailable =
    query.isError || !riskGuard || riskGuard.mode !== (appMode === 'analyzer' ? 'analyze' : 'live')
  return {
    riskGuard,
    isLocked: unavailable || Boolean(riskGuard?.is_locked || riskGuard?.entries_paused),
    lockReason: unavailable
      ? 'Risk unavailable'
      : riskGuard?.entries_paused
        ? 'Entries paused'
        : (riskGuard?.lock_reason ?? null),
    unavailable,
    refreshRiskGuard,
    isLoading: query.isLoading,
  }
}
