import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { scalpingApi } from '@/api/scalping'

export function frontMonth(rows: { symbol: string; expiry: string }[], now = Date.now()) {
  let closest = Infinity,
    symbol = ''
  for (const row of rows) {
    if (!/^NIFTY\d{2}[A-Z]{3}\d{2}FUT$/.test(row.symbol)) continue
    const m = /^(\d{2})-?([A-Z]{3})-?(\d{2}|\d{4})$/.exec((row.expiry || '').toUpperCase())
    if (!m) continue
    const month = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(m[2])
    if (month < 0 || month % 3 !== 0) continue
    const year = Number(m[3]) + (m[3].length === 2 ? 2000 : 0)
    const end = Date.UTC(year, month / 3, Number(m[1]), 10, 0)
    if (
      new Date(end).getUTCDate() !== Number(m[1]) ||
      row.symbol !== 'NIFTY' + m[1] + m[2] + m[3].slice(-2) + 'FUT'
    )
      continue
    if (end > now && end < closest) {
      closest = end
      symbol = row.symbol
    }
  }
  return symbol
}

export function useReferenceFuture(eligible: boolean, blocked: boolean) {
  const [requested, choose] = useState(false)
  const enabled = eligible && requested && !blocked
  useEffect(() => {
    if (!eligible || blocked) choose(false)
  }, [eligible, blocked])
  const query = useQuery({
    queryKey: ['scalping', 'reference', 'NFO', 'NIFTY'],
    queryFn: () => scalpingApi.futures('NIFTY', 'NFO'),
    enabled,
    retry: false,
    staleTime: 60000,
    refetchInterval: enabled ? 60000 : false,
  })
  const symbol = enabled ? frontMonth(query.data?.data ?? []) : ''
  const button =
    eligible && !blocked ? (
      <button
        className="reference-toggle"
        type="button"
        aria-pressed={!!symbol}
        title="Chart only • ATM, orders and spot protections stay on spot"
        onClick={() => choose(!requested)}
      >
        {symbol ? (
          <span>
            {symbol} · Spot ↩<br />
            <small>Chart only · ATM &amp; SL/TP on spot</small>
          </span>
        ) : enabled ? (
          query.isFetching ? (
            'Loading FUT · Cancel'
          ) : (
            'FUT unavailable · Back'
          )
        ) : (
          'Spot ⇄ FUT'
        )}
      </button>
    ) : null
  return { symbol, button }
}
