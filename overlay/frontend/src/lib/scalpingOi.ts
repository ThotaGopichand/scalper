import type { OIProfileResponse } from '@/types/scalping'

export function oiBias(pcr: number) {
  if (pcr >= 1.3) return 'Strong bullish'
  if (pcr > 1.1) return 'Bullish'
  if (pcr <= 0.7) return 'Strong bearish'
  if (pcr < 0.9) return 'Bearish'
  return 'Balanced'
}
export function readOi(profile: OIProfileResponse | null, spot?: number) {
  if (!profile || !Array.isArray(profile.strikes)) return null
  const reference = spot && Number.isFinite(spot) && spot > 0 ? spot : profile.underlying_ltp
  const valid = Number.isFinite(reference) && Number(reference) > 0
  let puts = 0,
    calls = 0,
    bestPut = 0,
    bestCall = 0
  let support: number | null = null,
    resistance: number | null = null
  const seen = new Set<number>()
  for (const row of profile.strikes) {
    if (!row) return null
    const { strike, call_oi: c, put_oi: p } = row
    if (
      !Number.isFinite(strike) ||
      strike <= 0 ||
      seen.has(strike) ||
      !Number.isFinite(c) ||
      !Number.isFinite(p) ||
      c < 0 ||
      p < 0
    )
      return null
    seen.add(strike)
    puts += p
    calls += c
    if (
      valid &&
      strike < Number(reference) &&
      p > 0 &&
      (p > bestPut || (p === bestPut && strike > Number(support)))
    ) {
      support = strike
      bestPut = p
    }
    if (
      valid &&
      strike > Number(reference) &&
      c > 0 &&
      (c > bestCall || (c === bestCall && strike < Number(resistance)))
    ) {
      resistance = strike
      bestCall = c
    }
  }
  const pcr = calls > 0 && puts > 0 ? Number((puts / calls).toFixed(2)) : null
  return {
    support,
    resistance,
    reference: valid ? reference : null,
    puts,
    calls,
    pcr,
    bias: pcr == null ? 'Unavailable' : oiBias(pcr),
  }
}
