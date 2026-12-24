import type { OptionChainRow, SelectedLeg } from '@/types/scalping'

export function buildLeg(
  row: OptionChainRow | undefined,
  type: 'ce' | 'pe',
  foExchange: string
): SelectedLeg | null {
  if (!row) return null
  const leg = row[type]
  if (!leg?.symbol || leg.exists === false) return null
  return {
    symbol: leg.symbol,
    exchange: foExchange,
    optionType: type === 'ce' ? 'CE' : 'PE',
    strike: row.strike,
    lotsize: leg.lotsize ?? 0,
    tickSize: leg.tick_size ?? 0,
  }
}

export function nearestStrike(rows: OptionChainRow[], spot?: number) {
  if (!rows.length || !spot || !Number.isFinite(spot) || spot <= 0) return undefined
  return rows.reduce(
    (best, r) => (Math.abs(r.strike - spot) < Math.abs(best - spot) ? r.strike : best),
    rows[0].strike
  )
}

export function atmStrike(rows: OptionChainRow[], spot?: number, snapshot?: number) {
  return (
    nearestStrike(rows, spot) ??
    nearestStrike(rows, snapshot) ??
    rows.find((row) => row.ce?.label === 'ATM' || row.pe?.label === 'ATM')?.strike
  )
}
