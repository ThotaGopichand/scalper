import { describe, expect, it } from 'vitest'
import {
  computeCausalRvolMap,
  computeVolumeCandleWidthPx,
  getConvictionShading,
  updateTailCausalRvol,
} from './volumeCandles'

describe('volumeCandles 1m zero-lag RVOL & sizing', () => {
  it('detects a sudden 1m volume spike immediately without self-diluting baseline', () => {
    const bars = Array.from({ length: 20 }, (_, i) => ({
      time: 1000 + i * 60,
      volume: 100,
    }))
    bars.push({ time: 1000 + 20 * 60, volume: 450 })

    const rvol = computeCausalRvolMap(bars, 0)
    // Prior 20 bars all have volume 100 -> median is 100 -> spike RVOL is 4.5 immediately
    expect(rvol.get(1000 + 20 * 60)).toBe(4.5)
    // Normal prior bars stay near 1.0 even after a big candle appears later
    expect(rvol.get(1000 + 10 * 60)).toBe(1)
  })

  it('prevents an earlier climax spike from masking a second spike 3 bars later', () => {
    const bars = Array.from({ length: 18 }, (_, i) => ({
      time: i * 60,
      volume: 100,
    }))
    // First spike
    bars.push({ time: 18 * 60, volume: 1200 })
    bars.push({ time: 19 * 60, volume: 110 })
    bars.push({ time: 20 * 60, volume: 95 })
    // Second spike
    bars.push({ time: 21 * 60, volume: 320 })

    const rvol = computeCausalRvolMap(bars, 0)
    expect(rvol.get(21 * 60)).toBeGreaterThanOrEqual(3.0)
  })

  it('updates trailing forming bar in O(lookback) on live ticks cleanly', () => {
    const bars = [
      { time: 60, volume: 200 },
      { time: 120, volume: 200 },
      { time: 180, volume: 50 },
    ]
    const map = computeCausalRvolMap(bars, 0)
    expect(map.get(180)).toBe(0.25)

    bars[2] = { time: 180, volume: 400 }
    const nextRvol = updateTailCausalRvol(map, bars, 0)
    expect(nextRvol).toBe(2)
    expect(map.get(180)).toBe(2)
  })

  it('bounds candle widths so quiet bars stay legible and spikes keep inter-bar gap', () => {
    const barSpacing = 12
    const dpr = 1
    const wLow = computeVolumeCandleWidthPx(barSpacing, dpr, 0.1)
    const wNorm = computeVolumeCandleWidthPx(barSpacing, dpr, 1.0)
    const wSpike = computeVolumeCandleWidthPx(barSpacing, dpr, 10.0)

    expect(wLow).toBeGreaterThanOrEqual(4)
    expect(wNorm).toBeGreaterThan(wLow)
    expect(wSpike).toBeGreaterThan(wNorm)
    expect(wSpike).toBeLessThan(barSpacing) // guaranteed breathing gap between candles
  })

  it('assigns Option A conviction shading tiers cleanly', () => {
    expect(getConvictionShading(0.4)).toMatchObject({
      tier: 'low',
      bodyAlpha: 0.5,
      brightenRim: false,
    })
    expect(getConvictionShading(1.0)).toMatchObject({
      tier: 'normal',
      bodyAlpha: 0.88,
      brightenRim: false,
    })
    expect(getConvictionShading(1.8)).toMatchObject({
      tier: 'spike',
      bodyAlpha: 1,
      brightenRim: true,
    })
  })
})
