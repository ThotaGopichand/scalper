import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { tradingApi } from '@/api/trading'
import { MarketDataManager } from '@/lib/MarketDataManager'
import { useAuthStore } from '@/stores/authStore'

interface CostEstimateProps {
  symbol?: string
  exchange?: string
  qty: number
  /** Triggers a fresh snapshot when strike, side, or underlying switches. */
  switchKey?: string
  showQty?: boolean
  decimals?: number
  className?: string
}

const CACHE_FRESH_MS = 5000

/**
 * Snapshot-based estimated buy cost (`LTP × qty`).
 *
 * Intentionally avoids live per-tick subscriptions so rapid market-data
 * ticks never re-render the order-entry bar. Refreshes only when switching
 * contracts/sides (`symbol`/`exchange`/`switchKey`) or when clicked/tapped.
 */
export function CostEstimate({
  symbol,
  exchange,
  qty,
  switchKey,
  showQty = false,
  decimals = 2,
  className = '',
}: CostEstimateProps) {
  const apiKey = useAuthStore((s) => s.apiKey)
  const [ltp, setLtp] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const reqIdRef = useRef(0)

  const syncSnapshot = useCallback(
    async (forceQuote: boolean): Promise<boolean> => {
      const reqId = ++reqIdRef.current
      if (!symbol || !exchange) {
        setLtp(null)
        setLoading(false)
        return false
      }
      const cached = MarketDataManager.getInstance().getCachedData(symbol, exchange)
      const cachedLtp = cached?.data?.ltp
      const isFresh =
        cachedLtp != null &&
        cachedLtp > 0 &&
        cached?.lastUpdate != null &&
        Date.now() - cached.lastUpdate < CACHE_FRESH_MS

      if (cachedLtp != null && cachedLtp > 0) {
        setLtp(cachedLtp)
        if (!forceQuote && isFresh) {
          setLoading(false)
          return false
        }
      }

      if (!apiKey) {
        setLoading(false)
        return false
      }
      setLoading(true)
      try {
        const res = await tradingApi.getQuotes(apiKey, symbol, exchange)
        if (reqId !== reqIdRef.current) return false
        const nextLtp = res.data?.ltp
        if (nextLtp != null && Number.isFinite(nextLtp) && nextLtp > 0) {
          setLtp(nextLtp)
        }
      } catch {
        // Keep last snapped value on transient quote error
      } finally {
        if (reqId === reqIdRef.current) setLoading(false)
      }
      return true
    },
    [apiKey, symbol, exchange]
  )

  // Refresh snapshot when instrument, strike, or active side changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: switchKey intentionally re-snapshots on side/strike switch
  useEffect(() => {
    const reqId = ++reqIdRef.current
    if (!symbol || !exchange) {
      setLtp(null)
      setLoading(false)
      return
    }
    const cached = MarketDataManager.getInstance().getCachedData(symbol, exchange)
    const cachedLtp = cached?.data?.ltp
    const isFresh =
      cachedLtp != null &&
      cachedLtp > 0 &&
      cached?.lastUpdate != null &&
      Date.now() - cached.lastUpdate < CACHE_FRESH_MS

    if (cachedLtp != null && cachedLtp > 0) {
      setLtp(cachedLtp)
      if (isFresh) {
        setLoading(false)
        return
      }
    } else {
      setLtp(null)
    }

    if (!apiKey) {
      setLoading(false)
      return
    }
    setLoading(true)
    tradingApi
      .getQuotes(apiKey, symbol, exchange)
      .then((res) => {
        if (reqId !== reqIdRef.current) return
        const nextLtp = res.data?.ltp
        if (nextLtp != null && Number.isFinite(nextLtp) && nextLtp > 0) {
          setLtp(nextLtp)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (reqId === reqIdRef.current) setLoading(false)
      })

    return () => {
      reqIdRef.current += 1
    }
  }, [apiKey, symbol, exchange, switchKey])

  const cost = ltp != null && qty > 0 ? ltp * qty : null
  const formatted =
    cost != null
      ? `₹${cost.toLocaleString('en-IN', {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })}`
      : '—'

  return (
    <button
      type="button"
      onClick={() => void syncSnapshot(true)}
      title="Tap to refresh estimated cost"
      className={`inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-[11px] text-[#86948A] tabular-nums transition-colors hover:bg-[#262A31] hover:text-[#DFE2EB] active:scale-95 ${className}`}
    >
      <span>
        Cost: {formatted}
        {showQty && cost != null ? ` · ${qty} qty` : ''}
      </span>
      <RefreshCw
        className={`h-2.5 w-2.5 opacity-60 ${loading ? 'animate-spin text-[#4EDEA3]' : ''}`}
      />
    </button>
  )
}
