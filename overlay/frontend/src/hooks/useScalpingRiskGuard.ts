/**
 * Shared React hook for server-enforced daily risk guard state & live lock updates.
 * Used identically by both Desktop (/scalping) and Mobile (/m).
 */
import { useCallback, useEffect, useState } from 'react'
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
  const [liveOverride, setLiveOverride] = useState<ScalpingRiskGuardState | null>(null)

  const query = useQuery({
    queryKey: [...RISK_GUARD_QUERY_KEY, appMode ?? 'default'],
    queryFn: async () => {
      const resp = await scalpingApi.getRiskGuard()
      return resp.data
    },
    staleTime: 3000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })

  const refreshRiskGuard = useCallback(async () => {
    setLiveOverride(null)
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
      setLiveOverride(next)
      qc.setQueryData([...RISK_GUARD_QUERY_KEY, appMode ?? 'default'], next)
    }
    socket.on('scalping_risk_lock_update', onLockUpdate)
    return () => {
      socket.off('scalping_risk_lock_update', onLockUpdate)
    }
  }, [socket, appMode, qc])

  const riskGuard = liveOverride ?? query.data ?? null

  const saveConfig = useCallback(
    async (cfg: {
      max_trade_loss_pct?: number
      reset_win_pct?: number
      streak_limit?: number
      max_daily_loss_pct?: number
    }) => {
      const resp = await scalpingApi.updateRiskGuardConfig(cfg)
      setLiveOverride(resp.data)
      qc.setQueryData([...RISK_GUARD_QUERY_KEY, appMode ?? 'default'], resp.data)
      return resp.data
    },
    [appMode, qc]
  )

  return {
    riskGuard,
    isLocked: Boolean(riskGuard?.is_locked),
    lockReason: riskGuard?.lock_reason ?? null,
    refreshRiskGuard,
    saveConfig,
    isLoading: query.isLoading,
  }
}
