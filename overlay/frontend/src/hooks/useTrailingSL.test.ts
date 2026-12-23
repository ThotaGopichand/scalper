import { describe, expect, it } from 'vitest'
import { evaluateTrail, type SLState } from './useTrailingSL'

const sl = (o: Partial<SLState>): SLState => ({
  symbol: 'NIFTY16JUN2623600CE',
  exchange: 'NFO',
  product: 'NRML',
  side: 'BUY',
  entry: 100,
  quantity: 65,
  initialSl: 90,
  trailingEnabled: false,
  trailingStep: 0,
  highestPrice: 100,
  lowestPrice: 100,
  currentSl: 90,
  target: 0,
  active: true,
  ...o,
})

describe('evaluateTrail', () => {
  describe('stop-loss', () => {
    it('long breaches at/below the stop', () => {
      expect(evaluateTrail(sl({ currentSl: 95 }), 95).reason).toBe('sl')
      expect(evaluateTrail(sl({ currentSl: 95 }), 94).breached).toBe(true)
    })
    it('long holds above the stop', () => {
      expect(evaluateTrail(sl({ currentSl: 95 }), 96).breached).toBe(false)
    })
    it('short breaches at/above the stop', () => {
      const r = evaluateTrail(sl({ side: 'SELL', currentSl: 105, initialSl: 105 }), 106)
      expect(r.breached).toBe(true)
      expect(r.reason).toBe('sl')
    })
  })

  describe('target', () => {
    it('long target breaches at/above', () => {
      const r = evaluateTrail(sl({ target: 120 }), 120)
      expect(r.breached).toBe(true)
      expect(r.reason).toBe('target')
    })
    it('short target breaches at/below', () => {
      const r = evaluateTrail(sl({ side: 'SELL', currentSl: 200, initialSl: 200, target: 80 }), 80)
      expect(r.breached).toBe(true)
      expect(r.reason).toBe('target')
    })
  })

  describe('trailing (Option 1 step-by-step cushion)', () => {
    it('long trail keeps initial cushion and does not tighten on noise below 1 step', () => {
      const s = sl({ trailingEnabled: true, trailingStep: 3, currentSl: 90 })
      const r0 = evaluateTrail(s, 102) // +2 pts < step(3)
      expect(r0.breached).toBe(false)
      expect(r0.next.currentSl).toBe(90)
      expect(r0.next.highestPrice).toBe(100)

      const r1 = evaluateTrail(r0.next, 103) // +3 pts == 1 step
      expect(r1.breached).toBe(false)
      expect(r1.next.currentSl).toBe(93)
      expect(r1.next.highestPrice).toBe(103)
    })
    it('long trail advances by whole steps and breaches on pullback', () => {
      const s = sl({ trailingEnabled: true, trailingStep: 3, currentSl: 90 })
      const r1 = evaluateTrail(s, 110) // +10 pts => 3 steps (+9), anchor -> 109
      expect(r1.breached).toBe(false)
      expect(r1.next.currentSl).toBe(99)
      expect(r1.next.highestPrice).toBe(109)

      const r2 = evaluateTrail(r1.next, 98.9)
      expect(r2.breached).toBe(true)
      expect(r2.reason).toBe('sl')
    })
    it('long trail never loosens on pullback and preserves mid-trade anchor', () => {
      const s = sl({
        trailingEnabled: true,
        trailingStep: 3,
        currentSl: 115,
        highestPrice: 120,
      })
      const rHold = evaluateTrail(s, 118)
      expect(rHold.next.currentSl).toBe(115)
      expect(rHold.next.highestPrice).toBe(120)

      const rStep = evaluateTrail(rHold.next, 123)
      expect(rStep.next.currentSl).toBe(118)
      expect(rStep.next.highestPrice).toBe(123)
    })
    it('short trail lowers the stop step-by-step and respects no-SL sentinel', () => {
      const r = evaluateTrail(
        sl({ side: 'SELL', currentSl: 110, trailingEnabled: true, trailingStep: 3 }),
        91
      )
      expect(r.breached).toBe(false)
      expect(r.next.currentSl).toBe(101)
      expect(r.next.lowestPrice).toBe(91)

      const targetOnly = evaluateTrail(
        sl({ currentSl: 0, target: 130, trailingEnabled: true, trailingStep: 2 }),
        115
      )
      expect(targetOnly.breached).toBe(false)
      expect(targetOnly.next.currentSl).toBe(0)
    })
  })
})
