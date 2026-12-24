import { describe, expect, it } from 'vitest'
import {
  computeMaxAffordable,
  computeScalpingCharges,
  defaultBrokeragePerOrder,
} from './scalpingCharges'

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
    const fills = [
      // Split partial fill under same orderid B1
      { orderid: 'B1', symbol: 'NIFTY15DEC2625800CE', exchange: 'NFO', action: 'BUY', quantity: 65, average_price: 100 },
      { orderid: 'B1', symbol: 'NIFTY15DEC2625800CE', exchange: 'NFO', action: 'BUY', quantity: 65, average_price: 100 },
      // Single sell fill S1
      { orderid: 'S1', symbol: 'NIFTY15DEC2625800CE', exchange: 'NFO', action: 'SELL', quantity: 130, average_price: 120 },
    ]
    const c20 = computeScalpingCharges(fills, 20)
    const c0 = computeScalpingCharges(fills, 0)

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
