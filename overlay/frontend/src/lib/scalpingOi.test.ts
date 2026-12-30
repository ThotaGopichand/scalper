import { it, expect } from 'vitest'
import { oiBias, readOi } from './scalpingOi'
import type { OIProfileResponse } from '@/types/scalping'
const data: OIProfileResponse = {
  status: 'success',
  underlying: 'NIFTY',
  exchange: 'NFO',
  expiry_date: '29DEC26',
  underlying_ltp: 25000,
  max_call_oi: 600,
  max_put_oi: 900,
  resistance_strike: 24950,
  support_strike: 25050,
  strikes: [
    { strike: 24950, put_oi: 400, call_oi: 600 },
    { strike: 25000, put_oi: 100, call_oi: 100 },
    { strike: 25050, put_oi: 900, call_oi: 300 },
  ],
}
it('restricts levels to the correct side and uses all strikes for PCR', () => {
  expect(readOi(data)).toMatchObject({ support: 24950, resistance: 25050, pcr: 1.4 })
  expect(readOi(data, 25060)).toMatchObject({ support: 25050, resistance: null })
  expect(readOi(data, 24940)).toMatchObject({ support: null, resistance: 24950 })
  expect(readOi({ ...data, underlying_ltp: undefined })).toMatchObject({
    support: null,
    resistance: null,
  })
})
it('selects the nearer tied strike and ignores missing OI', () => {
  expect(
    readOi({ ...data, strikes: data.strikes.map((x) => ({ ...x, put_oi: 20, call_oi: 0 })) }, 25030)
  ).toMatchObject({ support: 25000, resistance: null, pcr: null })
  expect(readOi({ ...data, strikes: [] })?.pcr).toBeNull()
  expect(readOi(null)).toBeNull()
})
it('keeps the boundary values consistent with the legend', () => {
  expect([0.7, 0.89, 0.9, 1.1, 1.11, 1.3].map(oiBias)).toEqual([
    'Strong bearish',
    'Bearish',
    'Balanced',
    'Balanced',
    'Bullish',
    'Strong bullish',
  ])
})
