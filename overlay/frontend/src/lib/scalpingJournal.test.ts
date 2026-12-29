import { describe, expect, it } from 'vitest'
import { type NetMtmSummary, computeScalpingCharges } from '@/lib/scalpingCharges'
import { buildTradeSessions, computeSessionScorecard } from '@/lib/scalpingBooks'
import {
  buildJournalSnapshot,
  formatJournalDateLabel,
  formatJournalShortDate,
  istDateString,
} from '@/lib/scalpingJournal'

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

describe('scalpingJournal', () => {
  it('derives IST date strings independent of the host timezone', () => {
    // 2026-12-27T03:00:00Z is 08:30 IST on the 27th.
    expect(istDateString(new Date(Date.UTC(2026, 11, 27, 3, 0, 0)))).toBe('2026-12-27')
    // 2026-12-26T18:00:00Z is 23:30 IST, still on the 26th.
    expect(istDateString(new Date(Date.UTC(2026, 11, 26, 18, 0, 0)))).toBe('2026-12-26')
    // 2026-12-27T18:30:00Z is exactly midnight IST on the 28th.
    expect(istDateString(new Date(Date.UTC(2026, 11, 27, 18, 30, 0)))).toBe('2026-12-28')
  })

  it('formats deterministic date labels', () => {
    expect(formatJournalDateLabel('2026-12-27')).toBe('Sun, 27 Dec 2026')
    expect(formatJournalDateLabel('2026-12-28')).toBe('Mon, 28 Dec 2026')
    expect(formatJournalShortDate('2026-12-27')).toBe('27 Dec')
    // Invalid input falls back to the raw string.
    expect(formatJournalDateLabel('not-a-date')).toBe('not-a-date')
  })

  it('builds a net snapshot from estimated net MTM and net scorecard', () => {
    const charges = computeScalpingCharges(fills, 20)
    const netMtm: NetMtmSummary = {
      status: 'estimated',
      grossMtm: 650,
      charges,
      netMtm: 650 - charges.totalCharges,
    }
    const sessions = buildTradeSessions(fills, [], { brokeragePerOrder: 20 })
    const scorecard = computeSessionScorecard(sessions)

    const snapshot = buildJournalSnapshot({ netMtm, scorecard, tradeSessions: sessions })

    expect(snapshot.version).toBe(1)
    expect(snapshot.grossMtm).toBe(650)
    expect(snapshot.chargesTotal).toBe(charges.totalCharges)
    expect(snapshot.netMtm).toBe(650 - charges.totalCharges)
    expect(snapshot.charges).toMatchObject({
      executedOrders: 2,
      brokeragePerOrder: 20,
      totalCharges: charges.totalCharges,
    })
    expect(snapshot.closedTrades).toBe(1)
    expect(snapshot.wins).toBe(1)
    expect(snapshot.losses).toBe(0)
    expect(snapshot.winRatePct).toBe(100)
    expect(snapshot.bestTradePnl).toBe(scorecard.netPnl)
    expect(snapshot.worstTradePnl).toBe(scorecard.netPnl)
    expect(snapshot.scorecardBasis).toBe('net')
    expect(snapshot.openTrades).toBe(0)
    expect(snapshot.totalTrades).toBe(1)
  })

  it('keeps gross-only fields when the net MTM estimate was unavailable', () => {
    const netMtm: NetMtmSummary = {
      status: 'unavailable',
      grossMtm: 1950,
      charges: null,
      netMtm: null,
      reason: 'incomplete-position-fills',
    }
    const sessions = buildTradeSessions(fills, [])
    const scorecard = computeSessionScorecard(sessions)

    const snapshot = buildJournalSnapshot({ netMtm, scorecard, tradeSessions: sessions })

    expect(snapshot.grossMtm).toBe(1950)
    expect(snapshot.netMtm).toBeNull()
    expect(snapshot.chargesTotal).toBeNull()
    expect(snapshot.charges).toBeNull()
    expect(snapshot.scorecardBasis).toBe('gross')
    expect(snapshot.wins).toBe(1)
  })
})
