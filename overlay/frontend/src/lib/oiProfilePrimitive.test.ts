import { describe, expect, it, vi } from 'vitest'
import {
  computeOIProfileLayout,
  type OIProfileData,
  OIProfilePrimitive,
} from './oiProfilePrimitive'

const sampleOI: OIProfileData = {
  underlying: 'NIFTY',
  exchange: 'NFO',
  expiry_date: '24DEC26',
  max_call_oi: 5_000_000,
  max_put_oi: 4_000_000,
  resistance_strike: 26000,
  support_strike: 25700,
  strikes: [
    { strike: 25700, call_oi: 1_000_000, put_oi: 4_000_000 },
    { strike: 25800, call_oi: 2_500_000, put_oi: 2_500_000 },
    { strike: 25900, call_oi: 3_000_000, put_oi: 1_200_000 },
    { strike: 26000, call_oi: 5_000_000, put_oi: 800_000 },
  ],
}

describe('oiProfilePrimitive', () => {
  it('computes proportional Call/Put bar widths and Support/Resistance Y positions', () => {
    const priceToY = (p: number) => ((26050 - p) / 400) * 400 // 1 px per point
    const layout = computeOIProfileLayout({
      data: sampleOI,
      priceToY,
      plotWidth: 800,
      plotHeight: 400,
      compact: false,
    })

    expect(layout.bars).toHaveLength(4)
    // Max width = min(116, 800 * 0.18 = 144) = 116px
    const bar26000 = layout.bars.find((b) => b.strike === 26000)!
    const bar25700 = layout.bars.find((b) => b.strike === 25700)!
    expect(bar26000.callWCss).toBeCloseTo(116, 2)
    expect(bar25700.putWCss).toBeCloseTo((4_000_000 / 5_000_000) * 116, 2)
    expect(layout.resistanceY).toBe(50)
    expect(layout.supportY).toBe(350)
  })

  it('uses narrower bars in compact mobile layout and skips empty OI cleanly', () => {
    const priceToY = (p: number) => ((26050 - p) / 400) * 300
    const layout = computeOIProfileLayout({
      data: sampleOI,
      priceToY,
      plotWidth: 320,
      plotHeight: 300,
      compact: true,
    })
    const maxCallBar = Math.max(...layout.bars.map((b) => b.callWCss))
    expect(maxCallBar).toBeLessThanOrEqual(58)

    const empty = computeOIProfileLayout({
      data: { ...sampleOI, max_call_oi: 0, max_put_oi: 0, strikes: [] },
      priceToY,
      plotWidth: 320,
      plotHeight: 300,
      compact: true,
    })
    expect(empty.bars).toHaveLength(0)
    expect(empty.resistanceY).toBeNull()
    expect(empty.supportY).toBeNull()
  })

  it('triggers host update only when options or OI data reference change', () => {
    const prim = new OIProfilePrimitive({ visible: false, compact: false, data: null })
    const requestUpdate = vi.fn()
    prim.attached({ requestUpdate } as never)

    prim.setOptions({ visible: false })
    expect(requestUpdate).not.toHaveBeenCalled()

    prim.setOptions({ visible: true, data: sampleOI })
    expect(requestUpdate).toHaveBeenCalledTimes(1)
  })
})
