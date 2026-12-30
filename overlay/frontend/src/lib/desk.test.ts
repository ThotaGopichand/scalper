import { groupThree } from './desk'
import { it, expect } from 'vitest'
import { analyze, guard, defaultLimits, breakEven, estimate, type Round } from './desk'
it('calculates fees at each brokerage setting and rounds breakeven up', () => {
  for (const rate of [0, 20] as const) {
    const s = 'NIFTY29DEC2625000PE',
      exit = breakEven(s, 65, 125, rate)!
    expect((exit - 125) * 65).toBeGreaterThanOrEqual(estimate(s, 65, 125, exit, rate) - 0.001)
    expect((exit - 0.05 - 125) * 65).toBeLessThan(estimate(s, 65, 125, exit - 0.05, rate))
  }
})
it('counts only closed legs with estimates and respects loss streaks', () => {
  const trades = [50, -40, 75, -20, -45, null].map(
    (net, i) =>
      ({ symbol: 'NIFTYCE', net, open: false, end: '2026-12-01 10:0' + i + ':00' }) as Round
  )
  const a = analyze([...trades, { ...trades[1], open: true }])
  expect([a.count, a.equity, a.peak, a.dd, a.streak]).toEqual([5, 20, 85, 65, 2])
  expect(a.avgWin).toBe(62.5)
})
it('all new limits default off and apply at the configured threshold', () => {
  const check = (cfg: Partial<typeof defaultLimits>) =>
    guard({ ...defaultLimits, ...cfg }, 4, -100, 400, 2, 3, 12000)
  expect(check({})).toBe('')
  for (const cfg of [
    { locked: true },
    { trades: 4 },
    { loss: 100 },
    { lots: 2 },
    { capital: 11000 },
    { streak: 2 },
    { drawdown: 500 },
  ])
    expect(check(cfg)).toBeTruthy()
})

it('groups 1m history without mutating or looking past the bucket', () => {
  const bar = { time: 0, open: 1, high: 4, low: 1, close: 2, volume: 10 }
  expect(groupThree([bar, { ...bar, time: 60, high: 7, close: 6 }, { ...bar, time: 180 }])).toEqual(
    [
      { ...bar, high: 7, close: 6, volume: 20 },
      { ...bar, time: 180 },
    ]
  )
})

it('reports gross and net for the same completed trades', () => {
  const closed = { symbol: 'CE', net: 90, gross: 100, fees: 10, open: false } as Round
  const a = analyze([closed, { ...closed, open: true }, { ...closed, gross: -25, net: -35 }])
  expect([a.gross, a.equity, a.fees]).toEqual([75, 55, 20])
})
