import { it, expect } from 'vitest'
import { accountPositions } from './scalpingScope'

it('keeps unrelated products separate, ignores flat quantities and distinguishes missing data', () => {
  const keys = new Set(['NFO:DEMO:NRML'])
  const held = { symbol: 'demo', exchange: 'NFO', product: 'NRML', quantity: '650' }
  const other = { ...held, product: 'MIS', quantity: -65 }
  expect(accountPositions([held, other, { ...held, quantity: '0' }], keys, true)).toEqual({
    outside: [other],
    incomplete: false,
    label: '2!',
  })
  expect(accountPositions([held], keys, true).label).toBe('1')
  expect(accountPositions([], keys, false).label).toBe('—')
  expect(accountPositions([{ ...held, quantity: 'N/A' }], keys, true).label).toBe('—')
})
