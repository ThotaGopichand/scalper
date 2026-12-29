import { describe, expect, it } from 'vitest'
import { computeScalpingCharges } from '@/lib/scalpingCharges'
import {
  buildTradeSessions,
  computeSessionScorecard,
  isBookTimestampToday,
  parseBookTimestampMs,
  sortOrdersByTimeDesc,
  sortTradesByTimeAsc,
} from '@/lib/scalpingBooks'
import type { ScalpingPositionRow } from '@/types/scalping'

describe('scalpingBooks', () => {
  it('parses OpenAlgo, Kotak, Sandbox, and bare time timestamps accurately', () => {
    const isoA = parseBookTimestampMs('2026-12-15 10:05:12')
    const isoB = parseBookTimestampMs('2026-12-15 10:05:13.250000')
    expect(isoB - isoA).toBe(1250)

    const dmony = parseBookTimestampMs('15-Dec-2026 10:05:12')
    expect(dmony).toBe(isoA)

    const dmy = parseBookTimestampMs('15/12/2026 10:05:12')
    expect(dmy).toBe(isoA)

    const bareA = parseBookTimestampMs('09:15:01')
    const bareB = parseBookTimestampMs('14:30:00')
    expect(bareB).toBeGreaterThan(bareA)

    expect(parseBookTimestampMs('')).toBe(0)
    expect(parseBookTimestampMs('not-a-date')).toBe(0)
  })

  it('treats missing, invalid, and prior-day timestamps as not today', () => {
    const now = new Date(2026, 11, 15, 12, 0, 0)
    expect(isBookTimestampToday('2026-12-15 10:00:00', now)).toBe(true)
    expect(isBookTimestampToday('15-Dec-2026 10:00:00', now)).toBe(true)
    expect(isBookTimestampToday('2026-12-14 23:59:59', now)).toBe(false)
    expect(isBookTimestampToday('', now)).toBe(false)
    expect(isBookTimestampToday(undefined, now)).toBe(false)
    expect(isBookTimestampToday('not-a-date', now)).toBe(false)
  })

  it('sorts orders newest-first with orderid tie-breaker without mutating input', () => {
    const raw = [
      { orderid: '101', timestamp: '15-Dec-2026 09:20:00' },
      { orderid: '103', timestamp: '15-Dec-2026 10:15:05' },
      { orderid: '102', timestamp: '15-Dec-2026 10:15:05' },
      { orderid: '100', timestamp: '15-Dec-2026 09:15:00' },
    ]
    const sorted = sortOrdersByTimeDesc(raw)
    expect(sorted.map((o) => o.orderid)).toEqual(['103', '102', '101', '100'])
    expect(raw.map((o) => o.orderid)).toEqual(['101', '103', '102', '100'])

    const asc = sortTradesByTimeAsc(raw)
    expect(asc.map((o) => o.orderid)).toEqual(['100', '101', '102', '103'])
  })

  it('splits 3 separate round-trip trades on the same strike into 3 distinct trade sessions', () => {
    const positionRows: ScalpingPositionRow[] = [
      {
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        side: '-',
        netQty: 0,
        avgPrice: 0,
        ltp: 155,
        sl: null,
        target: null,
        trailingStep: null,
        unrealizedPnl: 0,
        realizedPnl: 2275,
        totalPnl: 2275,
        buyQty: 195,
        sellQty: 195,
        buyAvg: 110,
        sellAvg: 121.67,
      },
    ]

    // Broker returned fills out of chronological order
    const fills = [
      // Trade 2: BUY 100 -> SELL 115 (+15 pts)
      {
        orderid: '204',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 115,
        timestamp: '15-Dec-2026 10:15:00',
      },
      // Trade 3: BUY 130 -> SELL 120 (-10 pts, scaled in twice before exiting)
      {
        orderid: '205',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 125,
        timestamp: '15-Dec-2026 11:00:00',
      },
      // Trade 1: BUY 90 -> SELL 120 (+30 pts)
      {
        orderid: '201',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 90,
        timestamp: '15-Dec-2026 09:20:00',
      },
      {
        orderid: '203',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
        timestamp: '15-Dec-2026 10:05:00',
      },
      {
        orderid: '202',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 120,
        timestamp: '15-Dec-2026 09:30:00',
      },
      {
        orderid: '206',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 115,
        timestamp: '15-Dec-2026 11:10:00',
      },
    ]

    const sessions = buildTradeSessions(fills, positionRows)
    expect(sessions).toHaveLength(3)

    // Sorted newest-first: #3, #2, #1
    expect(sessions.map((s) => s.tradeIndex)).toEqual([3, 2, 1])

    expect(sessions[0]).toMatchObject({
      tradeIndex: 3,
      isOpen: false,
      buyQty: 65,
      buyAvg: 125,
      sellQty: 65,
      sellAvg: 115,
      spreadPts: -10,
      totalPnl: -650,
    })

    expect(sessions[1]).toMatchObject({
      tradeIndex: 2,
      isOpen: false,
      buyQty: 65,
      buyAvg: 100,
      sellQty: 65,
      sellAvg: 115,
      spreadPts: 15,
      totalPnl: 975,
    })

    expect(sessions[2]).toMatchObject({
      tradeIndex: 1,
      isOpen: false,
      buyQty: 65,
      buyAvg: 90,
      sellQty: 65,
      sellAvg: 120,
      spreadPts: 30,
      totalPnl: 1950,
    })
  })

  it('places open trades first and falls back to carryforward open positions with no today fills', () => {
    const positionRows: ScalpingPositionRow[] = [
      {
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        side: 'BUY',
        netQty: 65,
        avgPrice: 110,
        ltp: 130,
        sl: null,
        target: null,
        trailingStep: null,
        unrealizedPnl: 1300,
        realizedPnl: 650,
        totalPnl: 1950,
        buyQty: 130,
        sellQty: 65,
        buyAvg: 105,
        sellAvg: 110,
      },
      {
        symbol: 'NIFTY15DEC2625700PE',
        exchange: 'NFO',
        product: 'NRML',
        side: 'BUY',
        netQty: 65,
        avgPrice: 80,
        ltp: 95,
        sl: null,
        target: null,
        trailingStep: null,
        unrealizedPnl: 975,
        realizedPnl: 0,
        totalPnl: 975,
        buyQty: 0,
        sellQty: 0,
        buyAvg: 0,
        sellAvg: 0,
      },
    ]

    const fills = [
      {
        orderid: '1',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
        timestamp: '15-Dec-2026 09:20:00',
      },
      {
        orderid: '2',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 110,
        timestamp: '15-Dec-2026 09:30:00',
      },
      {
        orderid: '3',
        symbol: 'NIFTY15DEC2625900CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 110,
        timestamp: '15-Dec-2026 10:00:00',
      },
    ]

    const sessions = buildTradeSessions(fills, positionRows)
    expect(sessions).toHaveLength(3)
    expect(sessions[0].isOpen).toBe(true)
    expect(sessions[1].isOpen).toBe(true)
    expect(sessions[2].isOpen).toBe(false)
    expect(sessions.find((s) => s.symbol === 'NIFTY15DEC2625700PE')).toMatchObject({
      isOpen: true,
      netQty: 65,
      totalPnl: 975,
    })

    const scorecard = computeSessionScorecard(sessions)
    expect(scorecard).toMatchObject({
      closedCount: 1,
      wins: 1,
      losses: 0,
      winRatePct: 100,
    })
    expect(scorecard.netPnl).toBeGreaterThan(0)
    expect(scorecard.bestTradePnl).toBeGreaterThan(0)
  })

  it('attaches per-trade estimated charges and netPnl when a brokerage rate is given', () => {
    const fills = [
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625700PE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
        timestamp: '15-Dec-2026 09:20:00',
      },
      {
        orderid: 'S1',
        symbol: 'NIFTY15DEC2625700PE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 110,
        timestamp: '15-Dec-2026 09:30:00',
      },
    ]

    const sessions = buildTradeSessions(fills, [], { brokeragePerOrder: 20 })
    expect(sessions).toHaveLength(1)
    const s = sessions[0]
    expect(s.totalPnl).toBe(650)
    expect(s.fills).toHaveLength(2)
    expect(s.charges).not.toBeNull()
    expect(s.charges?.executedOrders).toBe(2)
    // Same charge engine as the daily estimate, applied to this trade's fills.
    expect(s.charges?.totalCharges).toBe(computeScalpingCharges(fills, 20).totalCharges)
    expect(s.netPnl).toBeCloseTo(s.totalPnl - (s.charges?.totalCharges ?? 0), 6)
    expect(s.netPnl).toBeLessThan(s.totalPnl) // charges are strictly positive
  })

  it('judges win/loss on net P&L: a tiny gross winner becomes a net loser', () => {
    const fills = [
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2626000CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 1,
        average_price: 100,
        timestamp: '15-Dec-2026 09:20:00',
      },
      {
        orderid: 'S1',
        symbol: 'NIFTY15DEC2626000CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 1,
        average_price: 130,
        timestamp: '15-Dec-2026 09:30:00',
      },
    ]

    const sessions = buildTradeSessions(fills, [], { brokeragePerOrder: 20 })
    expect(sessions).toHaveLength(1)
    expect(sessions[0].totalPnl).toBe(30) // gross +₹30 …
    // … but 2 orders × ₹20 brokerage + statutory charges exceed the gross win.
    const scorecard = computeSessionScorecard(sessions)
    expect(scorecard.basis).toBe('net')
    expect(scorecard.wins).toBe(0)
    expect(scorecard.losses).toBe(1)
    expect(scorecard.winRatePct).toBe(0)
    expect(scorecard.netPnl).toBeLessThan(0)
    expect(scorecard.bestTradePnl).toBe(scorecard.netPnl)
    expect(scorecard.worstTradePnl).toBe(scorecard.netPnl)
  })

  it('falls back to gross basis when sessions carry no charge estimate', () => {
    const fills = [
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625700PE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 90,
        timestamp: '15-Dec-2026 09:20:00',
      },
      {
        orderid: 'S1',
        symbol: 'NIFTY15DEC2625700PE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 65,
        average_price: 100,
        timestamp: '15-Dec-2026 09:30:00',
      },
    ]

    const sessions = buildTradeSessions(fills, [])
    expect(sessions).toHaveLength(1)
    expect(sessions[0].charges).toBeNull()
    expect(sessions[0].netPnl).toBeNull()

    const scorecard = computeSessionScorecard(sessions)
    expect(scorecard.basis).toBe('gross')
    expect(scorecard.wins).toBe(1)
    expect(scorecard.losses).toBe(0)
    expect(scorecard.netPnl).toBe(sessions[0].totalPnl)
  })
})
