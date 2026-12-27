import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  brokerageStorageKey,
  computeMaxAffordable,
  computeNetMtm,
  computeScalpingCharges,
  defaultBrokeragePerOrder,
  loadBrokerageRate,
  saveBrokerageRate,
  subscribeBrokerageRate,
  validateChargeTrade,
} from './scalpingCharges'

const fills = [
  {
    orderid: 'B1',
    symbol: 'NIFTY15DEC2625800CE',
    exchange: 'NFO',
    product: 'NRML',
    action: 'BUY',
    quantity: 65,
    average_price: 100,
  },
  {
    orderid: 'S1',
    symbol: 'NIFTY15DEC2625800CE',
    exchange: 'NFO',
    product: 'NRML',
    action: 'SELL',
    quantity: 65,
    average_price: 120,
  },
]

const matchedClosedRow = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  product: 'NRML',
  netQty: 0,
  buyQty: 65,
  sellQty: 65,
  totalPnl: 1300,
  avgPrice: 0,
  ltp: 120,
}

function installFakeBrowser() {
  type Listener = (event: { type?: string; [key: string]: unknown }) => void
  const listeners = new Map<string, Set<Listener>>()
  const store = new Map<string, string>()
  const fakeWindow = {
    addEventListener(type: string, listener: Listener) {
      const set = listeners.get(type) ?? new Set<Listener>()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener)
    },
    dispatchEvent(event: { type?: string }) {
      const set = listeners.get(event.type ?? '')
      if (set) {
        for (const listener of Array.from(set)) listener(event)
      }
      return true
    },
  }
  class FakeCustomEvent {
    type: string
    detail: unknown
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type
      this.detail = init?.detail
    }
  }
  const localStorage = {
    getItem(key: string) {
      return store.has(key) ? (store.get(key) as string) : null
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
    removeItem(key: string) {
      store.delete(key)
    },
    clear() {
      store.clear()
    },
  }
  const emitStorage = (key: string | null, newValue: string | null) => {
    const event = { type: 'storage', key, newValue }
    const set = listeners.get('storage')
    if (set) {
      for (const listener of Array.from(set)) listener(event)
    }
  }
  vi.stubGlobal('window', fakeWindow)
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('CustomEvent', FakeCustomEvent)
  return { localStorage, emitStorage }
}

describe('scalpingCharges & affordability', () => {
  it('defaults brokerage to 0 for zero-brokerage brokers and 20 for flat-fee brokers', () => {
    expect(defaultBrokeragePerOrder('shoonya')).toBe(0)
    expect(defaultBrokeragePerOrder('flattrade')).toBe(0)
    expect(defaultBrokeragePerOrder('mstock')).toBe(0)
    expect(defaultBrokeragePerOrder('kotak')).toBe(20)
    expect(defaultBrokeragePerOrder('zerodha')).toBe(20)
    expect(defaultBrokeragePerOrder(undefined)).toBe(20)
  })

  it('computes NSE options brokerage once per orderid and applies 2026 STT/GST/stamp rules', () => {
    const splitFills = [
      // Split partial fill under same orderid B1
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
      },
      {
        orderid: 'B1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'BUY',
        quantity: 65,
        average_price: 100,
      },
      // Single sell fill S1
      {
        orderid: 'S1',
        symbol: 'NIFTY15DEC2625800CE',
        exchange: 'NFO',
        product: 'NRML',
        action: 'SELL',
        quantity: 130,
        average_price: 120,
      },
    ]
    const c20 = computeScalpingCharges(splitFills, 20)
    const c0 = computeScalpingCharges(splitFills, 0)

    expect(c20.executedOrders).toBe(2)
    expect(c20.buyTurnover).toBe(13000)
    expect(c20.sellTurnover).toBe(15600)
    expect(c20.brokerage).toBe(40)
    expect(c0.brokerage).toBe(0)
    // Sell STT 0.15% of 15,600 = 23.4 -> rounded 23
    expect(c20.stt).toBe(23)
    expect(c20.totalCharges).toBeGreaterThan(c0.totalCharges)
    // Brokerage diff 40 + 18% GST = 47.20
    expect(c20.totalCharges - c0.totalCharges).toBeCloseTo(47.2, 2)
  })

  it('estimates net MTM only when position rows and fills cover the same scope', () => {
    const estimated = computeNetMtm(1300, fills, 20, {
      positionRows: [matchedClosedRow],
    })
    expect(estimated.status).toBe('estimated')
    if (estimated.status !== 'estimated') throw new Error('expected estimated result')
    expect(estimated.grossMtm).toBe(1300)
    expect(estimated.charges).toEqual(computeScalpingCharges(fills, 20))
    expect(estimated.netMtm).toBeCloseTo(1300 - estimated.charges.totalCharges, 6)

    const empty = computeNetMtm(0, [], 20, { positionRows: [] })
    expect(empty.status).toBe('estimated')
    if (empty.status !== 'estimated') throw new Error('expected estimated result')
    expect(empty.charges.totalCharges).toBe(0)
    expect(empty.netMtm).toBe(0)
  })

  it('returns a discriminated unavailable result without ever exposing a numeric net MTM', () => {
    const unavailable = computeNetMtm(1300, fills, 20, {
      sourcesReady: false,
      positionRows: [matchedClosedRow],
    })
    expect(unavailable).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'sources-unavailable',
    })

    const incomplete = computeNetMtm(1300, fills, 20, {
      positionRows: [{ ...matchedClosedRow, netQty: 130, avgPrice: 100, ltp: 120 }],
    })
    expect(incomplete).toEqual({
      status: 'unavailable',
      grossMtm: 1300,
      charges: null,
      netMtm: null,
      reason: 'incomplete-position-fills',
    })

    const carriedOpen = computeNetMtm(650, [], 20, {
      positionRows: [
        {
          ...matchedClosedRow,
          netQty: 65,
          buyQty: 0,
          sellQty: 0,
          totalPnl: 650,
          avgPrice: 100,
          ltp: 110,
        },
      ],
    })
    expect(carriedOpen).toEqual({
      status: 'unavailable',
      grossMtm: 650,
      charges: null,
      netMtm: null,
      reason: 'incomplete-position-fills',
    })
  })

  it('marks mismatched, malformed, and unknown-exchange inputs unavailable', () => {
    const scopeMismatch = computeNetMtm(1300, fills, 20, {
      positionRows: [{ ...matchedClosedRow, symbol: 'OTHER' }],
    })
    expect(scopeMismatch).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'scope-mismatch',
    })

    const grossMismatch = computeNetMtm(999, fills, 20, {
      positionRows: [matchedClosedRow],
    })
    expect(grossMismatch.status).toBe('unavailable')
    if (grossMismatch.status === 'unavailable') {
      expect(grossMismatch.reason).toBe('scope-mismatch')
      expect(grossMismatch.grossMtm).toBeNull()
      expect(grossMismatch.netMtm).toBeNull()
    }

    const malformedTrade = computeNetMtm(1300, [{ ...fills[0], orderid: '' }], 20, {
      positionRows: [matchedClosedRow],
    })
    expect(malformedTrade.status).toBe('unavailable')
    if (malformedTrade.status === 'unavailable') {
      expect(malformedTrade.reason).toBe('malformed-trade')
      expect(malformedTrade.grossMtm).toBeNull()
      expect(malformedTrade.netMtm).toBeNull()
    }

    const unknownExchange = computeNetMtm(
      1300,
      [fills[0], { ...fills[1], exchange: 'BINANCE' }],
      20,
      { positionRows: [matchedClosedRow] }
    )
    expect(unknownExchange.status).toBe('unavailable')
    if (unknownExchange.status === 'unavailable') {
      expect(unknownExchange.reason).toBe('unknown-exchange')
      expect(unknownExchange.netMtm).toBeNull()
    }

    const malformedPosition = computeNetMtm(650, [], 20, {
      positionRows: [
        {
          ...matchedClosedRow,
          netQty: 65,
          buyQty: 65,
          sellQty: 0,
          totalPnl: 650,
          avgPrice: 100,
          ltp: 0,
        },
      ],
    })
    expect(malformedPosition.status).toBe('unavailable')
    if (malformedPosition.status === 'unavailable') {
      expect(malformedPosition.reason).toBe('malformed-position')
      expect(malformedPosition.netMtm).toBeNull()
    }

    const duplicateRows = computeNetMtm(1300, fills, 20, {
      positionRows: [matchedClosedRow, matchedClosedRow],
    })
    expect(duplicateRows).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'scope-mismatch',
    })

    const qtyScopeMismatch = computeNetMtm(1300, fills, 20, {
      positionRows: [{ ...matchedClosedRow, buyQty: 130, sellQty: 65 }],
    })
    expect(qtyScopeMismatch).toEqual({
      status: 'unavailable',
      grossMtm: null,
      charges: null,
      netMtm: null,
      reason: 'scope-mismatch',
    })
  })

  it('validates trade fills before any charges can be estimated', () => {
    expect(validateChargeTrade(fills[0])).toEqual({ ok: true })
    expect(validateChargeTrade({ ...fills[0], orderid: '   ' })).toEqual({
      ok: false,
      reason: 'malformed-trade',
    })
    expect(validateChargeTrade({ ...fills[0], action: 'HOLD' })).toEqual({
      ok: false,
      reason: 'malformed-trade',
    })
    expect(validateChargeTrade({ ...fills[0], quantity: 0 })).toEqual({
      ok: false,
      reason: 'malformed-trade',
    })
    expect(validateChargeTrade({ ...fills[0], average_price: 0 })).toEqual({
      ok: false,
      reason: 'malformed-trade',
    })
    expect(
      validateChargeTrade({ ...fills[0], quantity: true as unknown as number })
    ).toEqual({
      ok: false,
      reason: 'malformed-trade',
    })
    expect(validateChargeTrade({ ...fills[0], exchange: 'UNKNOWN' })).toEqual({
      ok: false,
      reason: 'unknown-exchange',
    })
    expect(
      validateChargeTrade({ ...fills[0], quantity: '65' as unknown as number })
    ).toEqual({ ok: true })
  })

  it('calculates max affordable lots and shortfall accurately', () => {
    const res = computeMaxAffordable({
      availableCash: 25000,
      ltp: 150,
      lotsize: 65, // 1 lot = 9750
      selectedUnits: 3, // 3 lots = 29250
    })
    expect(res).toEqual({
      costPerUnit: 9750,
      maxUnits: 2,
      maxQty: 130,
      selectedCost: 29250,
      fitsSelected: false,
      shortfall: 4250,
    })
  })
})

describe('brokerage rate synchronization', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists the rate and syncs same-window and cross-tab subscribers', () => {
    const { emitStorage } = installFakeBrowser()
    const onChange = vi.fn()
    const unsubscribe = subscribeBrokerageRate('zerodha', onChange)

    saveBrokerageRate('zerodha', 0)
    expect(loadBrokerageRate('zerodha')).toBe(0)
    expect(onChange).toHaveBeenLastCalledWith(0)
    expect(onChange).toHaveBeenCalledTimes(1)

    emitStorage(brokerageStorageKey('zerodha'), '20')
    expect(onChange).toHaveBeenLastCalledWith(20)
    expect(onChange).toHaveBeenCalledTimes(2)

    emitStorage('unrelated-key', '0')
    expect(onChange).toHaveBeenCalledTimes(2)

    emitStorage(null, null)
    expect(onChange).toHaveBeenLastCalledWith(20)
    expect(onChange).toHaveBeenCalledTimes(3)

    unsubscribe()
    saveBrokerageRate('zerodha', 20)
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('normalizes storage keys and ignores invalid stored values', () => {
    const { localStorage } = installFakeBrowser()
    saveBrokerageRate('  ZERODHA ', 0)
    expect(localStorage.getItem(brokerageStorageKey('zerodha'))).toBe('0')
    expect(loadBrokerageRate('zerodha')).toBe(0)

    localStorage.setItem(brokerageStorageKey('shoonya'), 'not-a-rate')
    expect(loadBrokerageRate('SHOONYA')).toBe(0)
    saveBrokerageRate('shoonya', 20)
    expect(loadBrokerageRate('shoonya')).toBe(20)
  })
})
