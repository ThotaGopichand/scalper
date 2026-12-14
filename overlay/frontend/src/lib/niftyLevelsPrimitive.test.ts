import { describe, expect, it } from 'vitest'
import {
  computeDailyMoveLevels,
  computeRoundLevels,
  NiftyLevelsAxisPrimitive,
  NiftyLevelsPrimitive,
  pickAdaptiveLevelStep,
} from './niftyLevelsPrimitive'

describe('niftyLevelsPrimitive helpers', () => {
  it('picks 50-point step when spacing is wide enough and thins cleanly on zoom out', () => {
    expect(pickAdaptiveLevelStep(1.2, 50, 18)).toBe(50)
    expect(pickAdaptiveLevelStep(0.25, 50, 18)).toBe(100)
    expect(pickAdaptiveLevelStep(0.08, 50, 18)).toBe(250)
    expect(pickAdaptiveLevelStep(0.04, 50, 18)).toBe(500)
  })

  it('computes 00 and 50 psychological round levels inside range', () => {
    const levels = computeRoundLevels(25880, 26015, 50)
    expect(levels).toEqual([
      { price: 25900, isHundred: true },
      { price: 25950, isHundred: false },
      { price: 26000, isHundred: true },
    ])
  })

  it('computes daily +/-50 and +/-100 levels relative to previous close', () => {
    const levels = computeDailyMoveLevels(25810, 26030, 25921.8, 50)
    expect(levels.map((l) => l.offset)).toEqual([-100, -50, 0, 50, 100])
    expect(levels.find((l) => l.offset === 0)?.price).toBeCloseTo(25921.8, 4)
    expect(levels.find((l) => l.offset === 50)?.price).toBeCloseTo(25971.8, 4)
    expect(levels.find((l) => l.offset === -100)?.isHundred).toBe(true)
    expect(levels.find((l) => l.offset === -50)?.isHundred).toBe(false)
  })

  it('returns empty daily levels when prevClose is missing or invalid', () => {
    expect(computeDailyMoveLevels(25800, 26000, null, 50)).toEqual([])
    expect(computeDailyMoveLevels(25800, 26000, 0, 50)).toEqual([])
    expect(computeDailyMoveLevels(26000, 25800, 25900, 50)).toEqual([])
  })

  it('NiftyLevelsPrimitive renders behind candles and NiftyLevelsAxisPrimitive draws axis badges unclipped', () => {
    const prim = new NiftyLevelsPrimitive({ visible: true, prevClose: 25920 })
    const axisPrim = new NiftyLevelsAxisPrimitive({ visible: true, prevClose: 25920 })
    expect(prim.zOrder()).toBe('bottom')
    expect(prim.autoscaleInfo()).toBeNull()
    expect(prim.hitTest()).toBeNull()
    expect(axisPrim.zOrder()).toBe('normal')
    expect(axisPrim.autoscaleInfo()).toBeNull()
    expect(axisPrim.hitTest()).toBeNull()
  })
})
