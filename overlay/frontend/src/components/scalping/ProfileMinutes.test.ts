import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProfileMinutes, seedMinutes } from '@/lib/profileMinutes'
import { bounds, distribution, initialStudies, wallMinute, type StudyBar } from '@/lib/scalpStudies'
const t = Date.UTC(2025, 8, 5, 9, 15) / 1000
function row(time: number, volume = 1, price = 95): StudyBar {
  return { time, low: price, high: price, close: price, volume }
}
const minutes = Array.from({ length: 30 }, (_, i) =>
  row(t + i * 60, i === 14 ? 1000 : 1, i === 14 ? 105 : 95)
)
const chart = [{ ...row(t, 1014), high: 105 }, row(t + 900, 15)]
afterEach(() => vi.useRealTimers())
describe('one-minute volume input', () => {
  it.each([
    'Session',
    'Fixed',
    'Visible',
    'Previous',
    'Rectangle',
  ] as const)('uses every minute of selected %s candles', (range) => {
    const load = vi.fn()
    seedMinutes(range, 'NFO', minutes)
    const m = new ProfileMinutes(range, 'NFO', '15m', load, vi.fn())
    const bars = range === 'Previous' ? [...chart, row(t + 86400)] : chart
    const v = {
      ...initialStudies,
      range,
      from: wallMinute(t),
      to: wallMinute(t),
      box: { from: wallMinute(t), to: wallMinute(t), low: 104, high: 106 },
    }
    const [a, b] = bounds(bars, v, 0, 0)
    const { rows, status } = m.select(bars, a, b)
    expect(status).toBe('1m')
    const p = distribution(rows, 0, rows.length - 1, v, false)!
    expect(p.total).toBe(
      range === 'Rectangle' ? 1000 : range === 'Previous' || range === 'Session' ? 1029 : 1014
    )
    expect(p.poc).toBeGreaterThan(104)
    expect(load).not.toHaveBeenCalled()
  })
  it('shares requests, uses the proper date and reuses minutes after switching intervals', async () => {
    vi.useFakeTimers()
    const load = vi.fn(async () => ({ candles: minutes }))
    const create = (tf: string) => new ProfileMinutes('same', 'NFO', tf, load, vi.fn())
    const a = create('15m'),
      b = create('15m')
    for (let i = 0; i < 20; i++) {
      a.select(chart, 0, 1)
      b.select(chart, 0, 1)
    }
    await vi.advanceTimersByTimeAsync(500)
    expect(load).toHaveBeenCalledExactlyOnceWith('same', 'NFO', '1m', '2025-09-05')
    expect(create('5m').select([row(t, 5)], 0, 0).rows).toHaveLength(5)
    expect(create('3m').select([row(t, 3)], 0, 0).rows).toHaveLength(3)
    expect(a.select(chart, 0, 1).rows).toHaveLength(30)
    expect(load).toHaveBeenCalledTimes(1)
  })
  it('only requests missing days, skips calendar gaps, isolates symbols, and stops queued work', async () => {
    vi.useFakeTimers()
    const load = vi.fn(async () => ({ candles: minutes }))
    const a = new ProfileMinutes('two', 'NFO', '5m', load, vi.fn())
    const b = new ProfileMinutes('cancel', 'NFO', '5m', load, vi.fn())
    b.select(chart, 0, 1)
    b.stop()
    a.select([row(t, 5), row(t + 3 * 86400, 5)], 0, 1)
    await vi.advanceTimersByTimeAsync(800)
    expect(load.mock.calls).toEqual([
      ['two', 'NFO', '1m', '2025-09-05'],
      ['two', 'NFO', '1m', '2025-09-08'],
    ])
    expect(a.select([row(t + 3 * 86400, 5)], 0, 0).status).toBe('5m fallback')
  })
  it('uses the chart on failure, backs off and retries', async () => {
    vi.useFakeTimers()
    const load = vi
      .fn(async () => ({ candles: minutes }))
      .mockRejectedValueOnce(new Error('offline'))
    const a = new ProfileMinutes('retry', 'NFO', '15m', load, vi.fn())
    a.select(chart, 0, 1)
    await vi.advanceTimersByTimeAsync(500)
    expect(a.select(chart, 0, 1)).toEqual({ rows: chart, status: '15m fallback' })
    await vi.advanceTimersByTimeAsync(61000)
    a.select(chart, 0, 1)
    await vi.advanceTimersByTimeAsync(500)
    expect(a.select(chart, 0, 1).status).toBe('1m')
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('rolls cumulative volume into minute deltas only once and leaves source candles intact', () => {
    const a = new ProfileMinutes('stream', 'NFO', '5m', vi.fn(), vi.fn())
    seedMinutes('stream', 'NFO', [minutes[0]])
    a.tick(t, 95, 400)
    a.tick(t + 10, 99, 420)
    a.tick(t + 60, 103, 430)
    a.tick(t + 60, 103, 410)
    a.tick(t + 60, 103, 430)
    expect(a.select([row(t)], 0, 0).rows.map((b) => [b.high, b.volume])).toEqual([
      [99, 21],
      [103, 10],
    ])
    expect(minutes[0].volume).toBe(1)
  })
  it('rechecks current history once after five minutes, without per-tick calls', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(t * 1000))
    const load = vi.fn(async () => ({ candles: minutes }))
    const a = new ProfileMinutes('refresh', 'NFO', '15m', load, vi.fn())
    seedMinutes('refresh', 'NFO', minutes)
    await vi.advanceTimersByTimeAsync(299000)
    a.select(chart, 0, 1)
    expect(load).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    for (let i = 0; i < 20; i++) a.select(chart, 0, 1)
    await vi.advanceTimersByTimeAsync(500)
    expect(load).toHaveBeenCalledTimes(1)
  })
  it('falls back only for the incomplete candle, including the last candle of a past session', () => {
    seedMinutes('partial', 'NFO', minutes.slice(0, -2))
    const m = new ProfileMinutes('partial', 'NFO', '15m', vi.fn(), vi.fn())
    const { rows, status } = m.select(chart, 0, 1)
    expect(status).toBe('15m fallback')
    expect(rows).toEqual([...minutes.slice(0, 15), chart[1]])
  })
})
