import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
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

  const syncSnapshot = useCallback(
    async (forceQuote: boolean): Promise<boolean> => {
      if (!symbol || !exchange) {
        setLtp(null)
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
        if (!forceQuote && isFresh) return false
      }

      if (!apiKey) return false
      setLoading(true)
      try {
        const res = await tradingApi.getQuotes(apiKey, symbol, exchange)
        const nextLtp = res.data?.ltp
        if (nextLtp != null && Number.isFinite(nextLtp) && nextLtp > 0) {
          setLtp(nextLtp)
        }
      } catch {
        // Keep last snapped value on transient quote error
      } finally {
        setLoading(false)
      }
      return true
    },
    [apiKey, symbol, exchange]
  )

  // Refresh snapshot when instrument, strike, or active side changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: switchKey intentionally re-snapshots on side/strike switch
  useEffect(() => {
    let active = true
    if (!symbol || !exchange) {
      setLtp(null)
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
      if (isFresh) return
    } else {
      setLtp(null)
    }

    if (!apiKey) return
    setLoading(true)
    tradingApi
      .getQuotes(apiKey, symbol, exchange)
      .then((res) => {
        if (!active) return
        const nextLtp = res.data?.ltp
        if (nextLtp != null && Number.isFinite(nextLtp) && nextLtp > 0) {
          setLtp(nextLtp)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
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
