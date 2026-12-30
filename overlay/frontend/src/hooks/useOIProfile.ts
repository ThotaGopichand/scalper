/**
 * Polls cached Call/Put strike OI profile + OI Support/Resistance every 30s
 * for the chain, directional levels and PCR.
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
    receivedAt: query.dataUpdatedAt,
    oiProfile: active && !query.isError ? (query.data ?? null) : null,
    isLoading: active && query.isLoading,
    refetchOI: query.refetch,
  }
}
