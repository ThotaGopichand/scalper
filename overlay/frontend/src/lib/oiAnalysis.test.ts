import { describe, expect, it } from 'vitest'
import type { OIProfileResponse } from '@/types/scalping'
import { analyzeOIPlaybook, formatOI } from './oiAnalysis'

function makeProfile(overrides: Partial<OIProfileResponse> = {}): OIProfileResponse {
  return {
    status: 'success',
    underlying: 'NIFTY',
    exchange: 'NFO',
    expiry_date: '24DEC26',
    atm_strike: 25800,
    underlying_ltp: 25790,
    max_call_oi: 9_500_000,
    max_put_oi: 8_200_000,
    total_call_oi: 20_000_000,
    total_put_oi: 19_000_000,
    pcr: 0.95,
    resistance_strike: 25800,
    resistance_2_strike: 25900,
    support_strike: 25650,
    support_2_strike: 25600,
    atm_straddle: 180,
    strike_step: 50,
    strikes: [
      { strike: 25600, call_oi: 1_200_000, put_oi: 5_000_000, call_ltp: 240, put_ltp: 40 },
      { strike: 25650, call_oi: 1_500_000, put_oi: 8_200_000, call_ltp: 200, put_ltp: 52 },
      { strike: 25700, call_oi: 2_300_000, put_oi: 4_000_000, call_ltp: 162, put_ltp: 68 },
      { strike: 25750, call_oi: 3_500_000, put_oi: 2_500_000, call_ltp: 125, put_ltp: 85 },
      { strike: 25800, call_oi: 9_500_000, put_oi: 3_200_000, call_ltp: 92, put_ltp: 88 },
      { strike: 25850, call_oi: 4_200_000, put_oi: 900_000, call_ltp: 64, put_ltp: 112 },
      { strike: 25900, call_oi: 6_100_000, put_oi: 500_000, call_ltp: 42, put_ltp: 145 },
    ],
    updated_at: '11:15:00',
    ...overrides,
  }
}

describe('oiAnalysis', () => {
  it('formats Indian OI units compactly', () => {
    expect(formatOI(0)).toBe('0')
    expect(formatOI(850)).toBe('850')
    expect(formatOI(45_200)).toBe('45.2K')
    expect(formatOI(4_250_000)).toBe('42.5L')
    expect(formatOI(12_500_000)).toBe('1.25Cr')
  })

  it('computes tighter safe move, expected straddle move, and squeeze cutoff for PE at Resistance', () => {
    const res = analyzeOIPlaybook(makeProfile(), 25790)

    expect(res.activeSetup).toBe('PE_AT_RES')
    expect(res.zoneLabel).toBe('AT RESISTANCE · PE ZONE')
    expect(res.expectedMove.straddle).toBe(180)
    expect(res.expectedMove.oneSigma).toBe(153)
    expect(res.invalidationPrice).toBe(25817.5) // 25800 + 0.35 * 50

    // Room is 25790 - 25650 = 140; cappedRoom = min(140, 180*0.55=99) = 99
    // Tighter 35%..50% -> 35..50 pts
    expect(res.safeMove).not.toBeNull()
    expect(res.safeMove?.pointsLow).toBe(35)
    expect(res.safeMove?.pointsHigh).toBe(50)
    expect(res.safeMove?.targetNear).toBe(25755)
    expect(res.safeMove?.targetFar).toBe(25740)
    expect(res.failureRules.some((r) => r.id === 'wall_ratio' && r.severity === 'ok')).toBe(true)
    expect(res.ladderRows[0]?.strike).toBe(25900) // descending order
  })

  it('flags breakout squeeze, contested wall, and bullish PCR failure warnings', () => {
    const res = analyzeOIPlaybook(
      makeProfile({
        pcr: 1.5,
        strikes: [
          { strike: 25650, call_oi: 2_000_000, put_oi: 7_000_000 },
          { strike: 25800, call_oi: 8_000_000, put_oi: 7_500_000 },
        ],
      }),
      25825,
      'PE_AT_RES'
    )

    expect(res.zoneLabel).toBe('BREAKOUT ABOVE R1')
    expect(res.failureRules.find((r) => r.id === 'breakout')?.severity).toBe('danger')
    expect(res.failureRules.find((r) => r.id === 'wall_ratio')?.severity).toBe('danger')
    expect(res.failureRules.find((r) => r.id === 'pcr')?.severity).toBe('danger')
  })

  it('detects compressed R1==S1 pin zone and supports CE_AT_SUP mirror logic', () => {
    const res = analyzeOIPlaybook(
      makeProfile({
        resistance_strike: 25800,
        support_strike: 25800,
      }),
      25802,
      'CE_AT_SUP'
    )

    expect(res.failureRules.find((r) => r.id === 'span')?.severity).toBe('danger')

    const cleanCe = analyzeOIPlaybook(makeProfile(), 25660, 'CE_AT_SUP')
    expect(cleanCe.zoneLabel).toBe('AT SUPPORT · CE ZONE')
    expect(cleanCe.invalidationPrice).toBe(25632.5)
    expect(cleanCe.safeMove?.targetNear).toBeGreaterThan(25660)
  })
})
