import { describe, expect, it } from 'vitest'
import type { Position, Trade } from '@/types/trading'
import { buildScalpingDisplayMtm } from './scalpingMtm'
import { buildScalpingScopeKeySet, scalpingScopeKey } from './scalpingScope'

const position = (value: Record<string, unknown>) => value as unknown as Position
const trade = (value: Record<string, unknown>) => value as unknown as Trade

const symbol = 'NIFTY15DEC2625800CE'
const trackedKey = scalpingScopeKey(symbol, 'NFO', 'NRML')
const validTrackedSet = new Set([trackedKey])
const cleanTrackedScope = { hasMalformedRow: false, hasUnknownExchange: false }
const isToday = () => true

describe('scalping display MTM scope', () => {
  it.each([
    0, 20,
  ] as const)('shows recorded fees at ₹%i without inferring a missing exit', (rate) => {
    const fill = trade({
      orderid: '1',
      symbol,
      exchange: 'NFO',
      product: 'NRML',
      action: 'BUY',
      quantity: 65,
      average_price: 100,
      timestamp: '15-Dec-2026 10:00:00',
    })
    const input = {
      positions: [],
      trades: [fill],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: rate,
      sourcesReady: true,
      isToday,
    }
    const result = buildScalpingDisplayMtm(input)
    expect(result.netMtm.netMtm).toBeNull()
    expect(result.partialNet).toBeUndefined()
    const expired = 'NIFTY08DEC2625800PE'
    const matched = { ...input, positions: [position({ ...fill, ltp: 110 })] }
    const mixed = buildScalpingDisplayMtm({
      ...matched,
      trackedKeys: new Set([trackedKey, scalpingScopeKey(expired, 'NFO', 'NRML')]),
      trades: [fill, trade({ ...fill, symbol: expired, orderid: '2' })],
    })
    expect(mixed.netMtm.netMtm).toBeNull()
    expect(mixed.partialNet).toEqual({
      amount: buildScalpingDisplayMtm(matched).netMtm.netMtm,
      excluded: [expired + ' NRML'],
    })
    expect(mixed.executionCharges?.executedOrders).toBe(2)
    expect(result.executionCharges?.brokerage).toBe(rate)
    expect(result.executionCharges?.totalCharges).toBeGreaterThan(rate)
    expect(buildScalpingDisplayMtm({ ...input, sourcesReady: false }).executionCharges).toBeNull()
    expect(
      buildScalpingDisplayMtm({ ...input, trades: [fill, trade({})] }).executionCharges
    ).toBeNull()
  })

  it('normalizes tracked scope keys across mixed-case symbol, exchange, and product', () => {
    const tracked = buildScalpingScopeKeySet([
      { symbol: `  ${symbol.toLowerCase()}  `, exchange: 'nfo', product: 'nrml' },
    ])
    expect(tracked.hasMalformedRow).toBe(false)
    expect(tracked.hasUnknownExchange).toBe(false)
    expect(tracked.keys.has(trackedKey)).toBe(true)

    const badScope = buildScalpingScopeKeySet([
      { symbol, exchange: 'BINANCE', product: 'NRML' },
      { symbol, exchange: 'NFO', product: '' },
    ])
    expect(badScope.hasUnknownExchange).toBe(true)
    expect(badScope.hasMalformedRow).toBe(true)
    expect(badScope.keys.size).toBe(0)
  })

  it('estimates net MTM only from the normalized tracked scope and today fills', () => {
    const result = buildScalpingDisplayMtm({
      positions: [],
      trades: [
        trade({
          orderid: 'B1',
          symbol: symbol.toLowerCase(),
          exchange: 'nfo',
          product: 'nrml',
          action: 'BUY',
          quantity: 65,
          average_price: 100,
          timestamp: '15-Dec-2026 10:00:00',
        }),
        trade({
          orderid: 'S1',
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          action: 'SELL',
          quantity: 65,
          average_price: 120,
          timestamp: '15-Dec-2026 10:05:00',
        }),
        trade({
          orderid: 'OTHER',
          symbol: 'RELIANCE',
          exchange: 'NSE',
          product: 'MIS',
          action: 'BUY',
          quantity: 10,
          average_price: 2500,
          timestamp: '15-Dec-2026 10:01:00',
        }),
      ],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })

    expect(result.scopeIssue).toBeNull()
    expect(result.scopedTrades).toHaveLength(2)
    expect(result.displayPositionRows).toHaveLength(1)
    expect(result.grossMtm).toBe(1300)
    expect(result.netMtm.status).toBe('estimated')
    if (result.netMtm.status === 'estimated') {
      expect(result.netMtm.grossMtm).toBe(1300)
      expect(result.netMtm.netMtm).toBeCloseTo(1300 - result.netMtm.charges.totalCharges, 6)
      expect(result.netMtm.netMtm).toBeLessThan(1300)
    }
  })

  it('marks an open carried-forward position without today fills as incomplete', () => {
    const result = buildScalpingDisplayMtm({
      positions: [
        position({
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          quantity: 65,
          average_price: 100,
          ltp: 110,
        }),
      ],
      trades: [],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })

    expect(result.scopeIssue).toBeNull()
    expect(result.grossMtm).toBe(650)
    expect(result.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: 650,
      charges: null,
      netMtm: null,
      reason: 'incomplete-position-fills',
    })
  })

  it('marks a carried-forward position whose broker net qty exceeds today fills as incomplete', () => {
    const result = buildScalpingDisplayMtm({
      positions: [
        position({
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          quantity: 130,
          average_price: 90,
          ltp: 110,
        }),
      ],
      trades: [
        trade({
          orderid: 'B1',
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          action: 'BUY',
          quantity: 65,
          average_price: 100,
          timestamp: '15-Dec-2026 10:00:00',
        }),
      ],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })

    expect(result.netMtm.status).toBe('unavailable')
    if (result.netMtm.status === 'unavailable') {
      expect(result.netMtm.reason).toBe('incomplete-position-fills')
      expect(result.netMtm.grossMtm).toBe(2600)
      expect(result.netMtm.charges).toBeNull()
      expect(result.netMtm.netMtm).toBeNull()
    }
  })

  it('marks loading or failed book sources unavailable without exposing gross or net', () => {
    const result = buildScalpingDisplayMtm({
      positions: [],
      trades: [],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: false,
      isToday,
    })

    expect(result.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'sources-unavailable',
    })
  })

  it('marks malformed trades, malformed positions, and unknown exchanges unavailable', () => {
    const malformedTrade = buildScalpingDisplayMtm({
      positions: [],
      trades: [
        trade({
          orderid: '',
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          action: 'BUY',
          quantity: 65,
          average_price: 100,
          timestamp: '15-Dec-2026 10:00:00',
        }),
      ],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })
    expect(malformedTrade.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'malformed-trade',
    })

    const missingTimestamp = buildScalpingDisplayMtm({
      positions: [],
      trades: [
        trade({
          orderid: 'B1',
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          action: 'BUY',
          quantity: 65,
          average_price: 100,
        }),
      ],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })
    expect(missingTimestamp.netMtm.status).toBe('unavailable')
    if (missingTimestamp.netMtm.status === 'unavailable') {
      expect(missingTimestamp.netMtm.reason).toBe('malformed-trade')
      expect(missingTimestamp.netMtm.netMtm).toBeNull()
    }

    const malformedPosition = buildScalpingDisplayMtm({
      positions: [
        position({
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          quantity: 65,
          average_price: 100,
          ltp: 110,
        }),
      ],
      trades: [],
      trackedKeys: validTrackedSet,
      trackedScope: { hasMalformedRow: true, hasUnknownExchange: false },
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })
    expect(malformedPosition.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'malformed-scope',
    })

    const unknownExchange = buildScalpingDisplayMtm({
      positions: [
        position({
          symbol,
          exchange: 'BINANCE',
          product: 'NRML',
          quantity: 65,
          average_price: 100,
          ltp: 110,
        }),
      ],
      trades: [],
      trackedKeys: validTrackedSet,
      trackedScope: { hasMalformedRow: false, hasUnknownExchange: true },
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })
    expect(unknownExchange.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'unknown-exchange',
    })
  })

  it('treats a tracked position with missing average price or LTP as malformed', () => {
    const missingLtp = buildScalpingDisplayMtm({
      positions: [
        position({
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          quantity: 65,
          average_price: 100,
        }),
      ],
      trades: [],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })
    expect(missingLtp.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'malformed-position',
    })

    const missingAvg = buildScalpingDisplayMtm({
      positions: [
        position({
          symbol,
          exchange: 'NFO',
          product: 'NRML',
          quantity: 65,
          ltp: 110,
        }),
      ],
      trades: [],
      trackedKeys: validTrackedSet,
      trackedScope: cleanTrackedScope,
      slMap: {},
      brokeragePerOrder: 20,
      sourcesReady: true,
      isToday,
    })
    expect(missingAvg.displayPositionRows[0]?.netQty).toBe(65)
    expect(missingLtp.displayPositionRows[0]?.netQty).toBe(65)
    expect(missingAvg.netMtm).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'malformed-position',
    })
  })
})
