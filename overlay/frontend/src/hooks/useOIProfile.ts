/**
 * Polls cached Call/Put strike OI profile + OI Support/Resistance every 15s
 * ONLY when the Spot chart OI overlay toggle is enabled.
 */
import { useQuery } from '@tanstack/react-query'
import { scalpingApi } from '@/api/scalping'

export function useOIProfile(params: {
  underlying: string
  foExchange: string
  expiry: string
  enabled: boolean
  strikeCount?: number
}) {
  const { underlying, foExchange, expiry, enabled, strikeCount = 12 } = params
  const supported = foExchange === 'NFO' || foExchange === 'BFO'
  const active = Boolean(enabled && supported && underlying && expiry)

  const query = useQuery({
    queryKey: ['scalping', 'oi_profile', underlying, foExchange, expiry, strikeCount],
    queryFn: () => scalpingApi.getOIProfile(underlying, foExchange, expiry, strikeCount),
    enabled: active,
    refetchInterval: active ? 30_000 : false,
    refetchIntervalInBackground: false,
    staleTime: 28_000,
    refetchOnWindowFocus: true,
  })

  return {
    oiProfile: active ? (query.data ?? null) : null,
    isLoading: active && query.isLoading,
    refetchOI: query.refetch,
  }
}
