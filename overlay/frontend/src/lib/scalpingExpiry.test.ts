import { it, expect } from 'vitest'
import { sandboxExpired } from './scalpingExpiry'
it('matches sandbox NFO expiry settlement at 15:40 IST', () => {
  const close = Date.parse('2026-12-29T15:40:00+05:30')
  expect(sandboxExpired('analyzer', 'NFO', '29DEC26', close - 1)).toBe(false)
  expect(sandboxExpired('analyzer', 'NFO', '29DEC26', close)).toBe(true)
  expect(sandboxExpired('analyzer', 'NFO', '29-Dec-2026', close + 1)).toBe(true)
  expect(sandboxExpired('analyzer', 'NFO', '05JAN27', close)).toBe(false)
  expect(sandboxExpired('live', 'NFO', '29DEC26', close)).toBe(false)
  expect(sandboxExpired('analyzer', 'MCX', '29DEC26', close)).toBe(false)
})
