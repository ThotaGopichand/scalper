import { describe, expect, it } from 'vitest'
import { atmStrike, buildLeg, nearestStrike } from './scalpingChain'
describe('option chain', () => {
  it('uses the spot over the snapshot and falls back to the ATM label', () => {
    const row = {
      strike: 100,
      ce: { symbol: 'C', label: 'ATM' },
      pe: { symbol: 'P', label: 'ATM' },
    }
    const rows = [row, { ...row, strike: 110 }]
    expect(atmStrike(rows, 108, 100)).toBe(110)
    expect(atmStrike(rows, undefined, 110)).toBe(110)
    expect(atmStrike(rows)).toBe(100)
  })
  it('does not allow stepping onto a non-existent contract to produce a tradable leg', () => {
    const row = {
      strike: 100,
      ce: { symbol: 'C', label: '', exists: false },
      pe: { symbol: 'P', label: '', lotsize: 25 },
    }
    expect(buildLeg(row, 'ce', 'NFO')).toBeNull()
    expect(buildLeg(row, 'pe', 'NFO')).toMatchObject({ optionType: 'PE', symbol: 'P', lotsize: 25 })
  })
  it('uses a listed strike and never assumes ATM when a quote is missing', () => {
    const leg = { symbol: 'x', label: '' }
    const rows = [100, 150, 250].map((strike) => ({ strike, ce: leg, pe: leg }))
    expect(nearestStrike(rows, 125)).toBe(100)
    expect(nearestStrike(rows, 228)).toBe(250)
    expect(nearestStrike(rows, Number.NaN)).toBeUndefined()
    expect(nearestStrike(rows, 0)).toBeUndefined()
    expect(nearestStrike([], 120)).toBeUndefined()
  })
})
