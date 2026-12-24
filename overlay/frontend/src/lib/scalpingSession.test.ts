import { describe, expect, it } from 'vitest'
import type { Trade } from '@/types/trading'
import { fillsCsv, sessionReview } from './scalpingSession'

function fill(id: number, action: Trade['action'], price: number): Trade {
  return {
    orderid: String(id),
    timestamp: `2026-12-16 10:00:0${id}`,
    symbol: 'NIFTY31DEC2625800CE',
    exchange: 'NFO',
    product: 'MIS',
    quantity: 10,
    average_price: price,
    trade_value: price * 10,
    action,
  }
}

describe('session review', () => {
  it('uses realized trades in closing order, ignoring an open position and sorting late fills', () => {
    const fills = [
      fill(1, 'BUY', 10),
      fill(2, 'SELL', 16),
      fill(3, 'BUY', 15),
      fill(4, 'SELL', 10),
      fill(5, 'SELL', 20),
      fill(6, 'BUY', 22),
      fill(7, 'BUY', 33),
    ].reverse()
    const result = sessionReview(fills, [])
    expect(result.curve).toEqual([0, 60, 10, -10])
    expect(result.drawdown).toBe(70)
    expect(result.stats).toMatchObject({ closedCount: 3, netPnl: -10, winRatePct: 33 })
    expect(fills[0].orderid).toBe('7')
  })
  it('measures a first loss from zero and handles an empty day', () => {
    expect(sessionReview([fill(1, 'BUY', 10), fill(2, 'SELL', 7)], []).drawdown).toBe(30)
    expect(sessionReview([], [])).toMatchObject({ curve: [0], closed: [], drawdown: 0 })
  })
  it('exports chronological, quoted CSV with broker strings protected from formula interpretation', () => {
    const csv = fillsCsv([
      fill(2, 'SELL', 5),
      { ...fill(1, 'BUY', 3), symbol: '  =CMD("a,b")', orderid: '@external' },
    ])
    const [header, buy, sell] = csv.split('\r\n')
    expect(header).toContain('Order ID')
    expect(buy).toContain("'@external")
    expect(buy).toContain('\'  =CMD(""a,b"")')
    expect(sell).toContain('"SELL","10","5"')
  })
})
