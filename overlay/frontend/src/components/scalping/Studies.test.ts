import { scalpingApi } from '@/api/scalping'
import { previousBars } from './StudyControls'
import { describe, expect, it, vi } from 'vitest'
import {
  bounds,
  distribution,
  initialStudies as defaults,
  istTime,
  pickedRange,
  makeBox,
  shiftEdge,
  normalize,
  clearStudies,
  withRange,
  saveStudies,
  loadStudies,
  studySnapshot,
  restoreStudies,
  studyScope,
  updateEma,
} from '@/lib/scalpStudies'
import { frontMonth } from './ReferenceFuture'

const bars = [1, 2, 3, 4, 5, 6].map((close, i) => ({
  time: istTime('2026-12-2' + (i < 3 ? 8 : 9) + 'T09:1' + (5 + (i % 3))),
  low: close,
  high: close,
  volume: i === 3 ? 100 : 10,
  close,
}))

describe('chart studies', () => {
  it('seeds EMA from a full SMA, then replaces the live candle without double counting ticks', () => {
    const values: number[] = []
    updateEma(bars, 3, values, 0)
    expect(values.slice(2)).toEqual([2, 3, 4, 5])
    expect(values[1]).toBeNaN()
    const changed = bars.map((x, i) => (i === 5 ? { ...x, close: 10 } : x))
    updateEma(changed, 3, values, 5)
    updateEma(changed, 3, values, 5)
    expect(values[5]).toBe(7)
  })
  it('selects IST sessions, viewport and fixed wall times', () => {
    expect(istTime('2026-12-29T09:15')).toBe(Date.UTC(2026, 11, 29, 9, 15) / 1000)
    expect(bounds(bars, { ...defaults, range: 'Session' }, 1, 2)).toEqual([3, 5])
    expect(bounds(bars, { ...defaults, range: 'Previous' }, 1, 2)).toEqual([0, 2])
    expect(bounds(bars, { ...defaults, range: 'Visible' }, 1, 2)).toEqual([1, 2])
    expect(
      bounds(
        bars,
        { ...defaults, range: 'Fixed', from: '2026-12-29T09:15', to: '2026-12-29T09:16' },
        1,
        2
      )
    ).toEqual([3, 4])
    expect(
      bounds(
        bars,
        { ...defaults, range: 'Fixed', from: '2026-12-22T09:15', to: '2026-12-29T09:16' },
        1,
        2
      )
    ).toEqual([0, -1])
  })
  it('conserves distributed volume and expands the value area around the peak', () => {
    const p = distribution(
      [
        { ...bars[0], low: 0, high: 4, volume: 40 },
        { ...bars[1], low: 2, high: 2, volume: 40 },
      ],
      0,
      1,
      { ...defaults, rows: 4 },
      false
    )!
    expect(Array.from(p.bins)).toEqual([10, 10, 50, 10])
    expect([p.poc, p.val, p.vah]).toEqual([2.5, 1, 3])
  })
  it('keeps TPO independent from volume and suppresses unavailable volume', () => {
    const flat = [{ ...bars[0], volume: 0 }]
    expect(distribution(flat, 0, 0, defaults, false)).toBeNull()
    expect(distribution(flat, 0, 0, defaults, true)?.poc).toBe(1)
    expect(distribution(flat, -1, -1, defaults, true)).toBeNull()
    expect(studyScope('NSE_INDEX', 'NIFTY')).toBe('Spot')
    expect(studyScope('NFO', 'NIFTY29DEC2625000CE')).toBe('CE')
    expect(studyScope('NFO', 'NIFTY29DEC26FUT')).toBe('Futures')
  })
  it('bounds settings restored from storage', () => {
    expect(normalize({ ...defaults, rows: 99999, area: -1, lines: [] })).toEqual(defaults)
  })
  it('skips expired and malformed contracts and rolls at 15:30 IST', () => {
    const rows = [
      { symbol: 'BANKNIFTY29DEC26FUT', expiry: '29-DEC-26' },
      { symbol: 'NIFTY26JAN27FUT', expiry: '26-JAN-2027' },
      { symbol: 'NIFTY29DEC26FUT', expiry: '29DEC26' },
    ]
    expect(frontMonth(rows, Date.UTC(2026, 11, 29, 9, 59))).toBe('NIFTY29DEC26FUT')
    expect(frontMonth(rows, Date.UTC(2026, 11, 29, 10))).toBe('NIFTY26JAN27FUT')
    expect(frontMonth(rows, Date.UTC(2027, 1, 1))).toBe('')
  })
})

it('fetches the prior available session at the original resolution without using the current day', async () => {
  const result = {
    status: 'success',
    symbol: 'NIFTY',
    exchange: 'NSE_INDEX',
    date: null,
    interval: '5m',
    candles: bars.map((b) => ({ ...b, open: b.close })),
  }
  const get = vi.spyOn(scalpingApi, 'getHistory').mockResolvedValue(result)
  try {
    const data = await previousBars('NIFTY', 'NSE_INDEX', '1m', Math.floor(bars[4].time / 86400))
    expect(get).toHaveBeenLastCalledWith('NIFTY', 'NSE_INDEX', '1m', '2026-12-28')
    expect(data).toHaveLength(3)
  } finally {
    get.mockRestore()
  }
})

it('maps chart picks to inclusive IST candles in either direction', () => {
  const forward = pickedRange(bars[1].time, bars[4].time)
  expect(forward).toEqual({ from: '2026-12-28T09:16', to: '2026-12-29T09:16' })
  expect(pickedRange(bars[4].time, bars[1].time)).toEqual(forward)
  expect(bounds(bars, { ...defaults, range: 'Fixed', ...forward }, 0, 5)).toEqual([1, 4])
  expect(
    bounds(bars, { ...defaults, range: 'Fixed', ...pickedRange(bars[1].time, bars[1].time) }, 0, 5)
  ).toEqual([1, 1])
})

it('snaps fixed edges independently without crossing or leaving loaded history', () => {
  expect(shiftEdge(bars, [1, 4], 'from', 1.6)).toEqual([3, 4])
  expect(shiftEdge(bars, [1, 4], 'to', -1.4)).toEqual([1, 3])
  expect(shiftEdge(bars, [1, 4], 'from', 9)).toEqual([4, 4])
  expect(shiftEdge(bars, [1, 4], 'to', -9)).toEqual([1, 1])
  expect(shiftEdge(bars, [1, 4], 'from', -9)).toEqual([0, 4])
  expect(shiftEdge(bars, [1, 4], 'to', 9)).toEqual([1, 5])
})

describe('quick indicators', () => {
  it('upgrades old colours and periods without losing the saved fixed range', () => {
    const v = normalize(
      JSON.parse(
        JSON.stringify({
          lines: [{ length: 15, color: '#5bbaff', enabled: true }],
          range: 'Fixed',
          from: '2026-12-29T09:15',
          to: '2026-12-29T10:00',
          rows: 60,
        })
      )
    )
    expect(v.lines[0]).toMatchObject({
      length: 15,
      source: 'Close',
      style: 'Solid',
      thickness: 1.6,
      enabled: true,
      color: '#5bbaff',
    })
    expect(v.POC && v.VAH && v.VAL).toBe(true)
    const cleared = clearStudies(v)
    expect(cleared.lines[0]).toMatchObject({ length: 15, enabled: false })
    expect(cleared.range).toBe('Off')
    expect(withRange(cleared, 'Fixed')).toMatchObject({ rows: 60, from: v.from, to: v.to })
  })
  it('remembers profile types independently, including after a workspace restore', () => {
    const v = { ...withRange(defaults, 'Visible'), POC: false, width: 28, rows: 82, levels: true }
    const next = { ...withRange(v, 'Session'), VAL: false, width: 11 }
    expect(next.POC).toBe(true)
    saveStudies('CE', next)
    const saved = studySnapshot()
    saveStudies('CE', defaults)
    restoreStudies(saved)
    const current = loadStudies('CE')
    expect(current).toMatchObject({ range: 'Session', width: 11, VAL: false })
    expect(withRange(current, 'Visible')).toMatchObject({
      POC: false,
      levels: true,
      width: 28,
      rows: 82,
    })
    expect(loadStudies('PE').range).toBe('Off')
    localStorage.clear()
  })
  it('applies the chosen source to both historical and forming EMA candles', () => {
    const points = bars.map((b, i) => ({
      ...b,
      open: 10 + i,
      high: 20 + i,
      low: 2 + i,
      close: 8 + i,
    }))
    for (const [source, seed] of [
      ['Close', 9],
      ['High', 21],
      ['Low', 3],
      ['Open', 11],
      ['HL2', 12],
      ['HLC3', 11],
      ['OHLC4', 11],
    ] as const) {
      const values: number[] = []
      updateEma(points.slice(0, 3), 3, values, 0, source)
      expect(values[2]).toBeCloseTo(seed)
      updateEma(points, 3, values, 3, source)
      expect(values[5]).toBeCloseTo(seed + 3)
    }
  })
})

describe('rectangle profile', () => {
  const box = makeBox({ time: bars[4].time, price: 16 }, { time: bars[1].time, price: 12 })
  const v = { ...withRange(defaults, 'Rectangle'), box, rows: 4 }
  it('clips time and price, preserving fixed dates separately', () => {
    expect(bounds(bars, v, 0, 5)).toEqual([1, 4])
    expect(box.low).toBe(12)
    expect(box.high).toBe(16)
    expect(normalize(v).box).toEqual(box)
    expect(withRange(v, 'Fixed').from).toBe('')
  })
  it('allocates fractional overlap instead of counting entire crossing candles', () => {
    const b = [
      { ...bars[0], low: 10, high: 20, volume: 100 },
      { ...bars[0], low: 12.5, high: 14.5, volume: 40 },
      { ...bars[0], low: 4, high: 6, volume: 500 },
    ]
    const result = distribution(b, 0, 2, v, false)!
    expect(result.total).toBeCloseTo(80)
    expect(Array.from(result.bins)).toEqual([20, 30, 20, 10])
  })
  it('accepts a flat in-box candle, excludes outside volume and counts TPO visits', () => {
    const flat = { ...bars[0], low: 13, high: 13, volume: 23 }
    expect(distribution([flat], 0, 0, v, false)?.total).toBe(23)
    expect(distribution(bars, 0, 4, v, false)).toBeNull()
    expect(distribution([{ ...flat, low: 11, high: 14, volume: 0 }], 0, 0, v, true)?.total).toBe(2)
  })
})
