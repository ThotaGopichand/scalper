import { act, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getHistory, mockTickState, seriesList, chartsList } = vi.hoisted(() => ({
  getHistory: vi.fn(),
  mockTickState: {
    data: new Map<string, { data: { ltp?: number; timestamp?: unknown; volume?: number } }>(),
  },
  seriesList: [] as Array<{
    type: string
    setData: ReturnType<typeof vi.fn>
    update: ReturnType<typeof vi.fn>
    applyOptions: ReturnType<typeof vi.fn>
    priceScale: () => { setOptions: ReturnType<typeof vi.fn> }
  }>,
  chartsList: [] as Array<{
    options: Record<string, unknown>
    fitContent: ReturnType<typeof vi.fn>
    setVisibleLogicalRange: ReturnType<typeof vi.fn>
    setTheme: ReturnType<typeof vi.fn>
    setSeriesType: ReturnType<typeof vi.fn>
    addPriceLine: ReturnType<typeof vi.fn>
    removePrimitive: ReturnType<typeof vi.fn>
    subscribeDrag: ReturnType<typeof vi.fn>
    subscribeDragCount: () => number
    emit: (event: string, payload: Record<string, unknown>) => void
  }>,
}))

vi.mock('openalgo-charts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('openalgo-charts')>()
  return {
    ...actual,
    createChart: (_container: HTMLElement, options: Record<string, unknown>) => {
      const listeners = new Map<string, Array<(p: Record<string, unknown>) => void>>()
      const dragSubs: Array<{
        onDrag: (id: string, price: number, time: number) => void
        onDragEnd?: (id: string, price: number, time: number) => void
      }> = []
      const c = {
        options,
        setDataContext: vi.fn(),
        setAutoScale: vi.fn(),
        setTheme: vi.fn(),
        setSeriesType: vi.fn(),
        theme: () => ({ upColor: '#0D8AFD', downColor: '#00BCD4', background: '#0A0E14' }),
        subscribeCrosshairMove: () => () => {},
        subscribeDrag: vi.fn(
          (
            onDrag: (id: string, price: number, time: number) => void,
            onDragEnd?: (id: string, price: number, time: number) => void
          ) => {
            const sub = { onDrag, onDragEnd }
            dragSubs.push(sub)
            return () => {
              const idx = dragSubs.indexOf(sub)
              if (idx >= 0) dragSubs.splice(idx, 1)
            }
          }
        ),
        subscribeDragCount: () => dragSubs.length,
        on: (event: string, cb: (p: Record<string, unknown>) => void) => {
          const list = listeners.get(event) ?? []
          list.push(cb)
          listeners.set(event, list)
          return () => {
            const cur = listeners.get(event) ?? []
            listeners.set(
              event,
              cur.filter((fn) => fn !== cb)
            )
          }
        },
        emit: (event: string, payload: Record<string, unknown>) => {
          // Match openalgo-charts: ns-resize PriceLines only arm primitive drags
          // when at least one subscribeDrag listener is active.
          if (
            (event === 'drag:start' || event === 'drag' || event === 'drag:end') &&
            dragSubs.length === 0
          ) {
            return
          }
          if (event === 'drag') {
            for (const sub of dragSubs) {
              sub.onDrag(String(payload.id ?? ''), Number(payload.price), 0)
            }
          } else if (event === 'drag:end') {
            for (const sub of dragSubs) {
              sub.onDragEnd?.(String(payload.id ?? ''), Number(payload.price), 0)
            }
          }
          for (const cb of listeners.get(event) ?? []) cb(payload)
        },
        getVisibleLogicalRange: () => ({ from: 0, to: 10 }),
        setVisibleLogicalRange: vi.fn(),
        fitContent: vi.fn(),
        addPriceLine: vi.fn((opts: Record<string, unknown>) => {
          const pl = {
            ...opts,
            price: Number(opts.price),
            setPrice: vi.fn((p: number) => {
              pl.price = p
            }),
            setLeftLabel: vi.fn((txt: string) => {
              pl.leftLabel = txt
            }),
            setOptions: vi.fn(),
            setDragGhost: vi.fn(),
          }
          return pl
        }),
        removePrimitive: vi.fn(),
        destroy: vi.fn(),
        addSeries: (type: string) => {
          const s = {
            type,
            setData: vi.fn(),
            update: vi.fn(),
            applyOptions: vi.fn(),
            priceScale: () => ({ setOptions: vi.fn() }),
          }
          seriesList.push(s)
          return s
        },
      }
      chartsList.push(c)
      return c
    },
  }
})

vi.mock('@/api/scalping', () => ({
  scalpingApi: { getHistory },
}))

vi.mock('@/hooks/useMarketData', () => ({
  useMarketData: () => ({ data: mockTickState.data }),
}))

import { applyScalpDrawTool } from '@/lib/scalpingDrawings'
import { SCALP_THEMES } from '@/lib/scalpingThemes'
import { isValidOhlc, parseTickEpochSec, ScalpChart } from './ScalpChart'

describe('ScalpChart guards and recovery', () => {
  beforeEach(() => {
    seriesList.length = 0
    chartsList.length = 0
    mockTickState.data = new Map()
    getHistory.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects non-positive OHLC bars', () => {
    expect(isValidOhlc({ time: 1796800000, open: 0, high: 0, low: 0, close: 0 })).toBe(false)
    expect(isValidOhlc({ time: 1796800000, open: 100, high: 105, low: 0, close: 102 })).toBe(false)
    expect(isValidOhlc({ time: 1796800000, open: 100, high: 105, low: 98, close: 102 })).toBe(true)
  })

  it('parses numeric ms/s timestamps and Kotak DD/MM/YYYY IST timestamps accurately', () => {
    const expectedDec07 = Math.floor((Date.UTC(2026, 11, 7, 10, 8, 45) - 19800 * 1000) / 1000)
    expect(parseTickEpochSec('07/12/2026 10:08:45')).toBe(expectedDec07)
    expect(parseTickEpochSec('07-12-2026 10:08:45')).toBe(expectedDec07)
    expect(parseTickEpochSec(1796618320274)).toBe(1796618320)
    expect(parseTickEpochSec(1796618320)).toBe(1796618320)
    expect(parseTickEpochSec('1796618320274')).toBe(1796618320)
  })

  it('filters zero history candles and ignores ltp <= 0 live ticks', async () => {
    getHistory.mockResolvedValueOnce({
      status: 'success',
      date: '2026-12-07',
      candles: [
        { time: 1796636400, open: 0, high: 0, low: 0, close: 0, volume: 0 },
        { time: 1796636460, open: 25720, high: 25735, low: 25715, close: 25730, volume: 0 },
      ],
    })

    const { rerender } = render(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" />)

    await waitFor(() => {
      const candleSeries = seriesList.find((s) => s.type === 'candlestick')
      expect(candleSeries?.setData).toHaveBeenLastCalledWith([
        { time: 1796636460 - 19800, open: 25720, high: 25735, low: 25715, close: 25730, volume: 0 },
      ])
    })

    const candleSeries = seriesList.find((s) => s.type === 'candlestick')
    expect(candleSeries).toBeDefined()
    candleSeries?.update.mockClear()

    // Zero LTP tick (e.g. Kotak empty quote/depth packet) must be ignored.
    mockTickState.data = new Map([
      ['NSE_INDEX:NIFTY', { data: { ltp: 0, timestamp: 1796616670000 } }],
    ])
    rerender(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" />)
    expect(candleSeries?.update).not.toHaveBeenCalled()

    // Valid positive tick updates the chart.
    mockTickState.data = new Map([
      ['NSE_INDEX:NIFTY', { data: { ltp: 25740, timestamp: '07/12/2026 10:08:15' } }],
    ])
    rerender(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" />)
    expect(candleSeries?.update).toHaveBeenCalledTimes(1)
  })

  it('recovers full history on retry when initial fetch fails', async () => {
    vi.useFakeTimers()
    getHistory
      .mockResolvedValueOnce({ status: 'error', message: 'rate limited' })
      .mockResolvedValueOnce({
        status: 'success',
        date: '2026-12-07',
        candles: Array.from({ length: 15 }, (_, i) => ({
          time: 1796636400 + i * 60,
          open: 25700 + i,
          high: 25710 + i,
          low: 25695 + i,
          close: 25705 + i,
          volume: 0,
        })),
      })

    const view = render(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" />)

    await act(async () => {
      await Promise.resolve()
    })
    expect(view.getByText('error: rate limited')).toBeTruthy()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })

    const candleSeries = seriesList.find((s) => s.type === 'candlestick')
    const lastCall = candleSeries?.setData.mock.calls.at(-1)?.[0] as unknown[]
    expect(lastCall).toHaveLength(15)
    expect(chartsList[0].fitContent).toHaveBeenCalled()
    expect(view.queryByText('error: rate limited')).toBeNull()
  })

  it('uses compact axis sizing and 36-bar default window when compact is true', async () => {
    getHistory.mockResolvedValueOnce({
      status: 'success',
      date: '2026-12-07',
      candles: Array.from({ length: 80 }, (_, i) => ({
        time: 1796636400 + i * 60,
        open: 100 + (i % 5),
        high: 104 + (i % 5),
        low: 98 + (i % 5),
        close: 102 + (i % 5),
        volume: 1000,
      })),
    })

    render(<ScalpChart symbol="NIFTY08DEC2625750CE" exchange="NFO" interval="1m" compact />)

    await waitFor(() => {
      expect(chartsList[0]?.setVisibleLogicalRange).toHaveBeenCalledWith({
        from: 45,
        to: 81,
      })
    })

    const opts = chartsList[0].options as {
      priceAxisWidth?: number
      timeAxisHeight?: number
      zoomAnchor?: string
      navigation?: { defaultVisibleBars?: number }
      theme?: { axisFontSize?: number }
    }
    expect(opts.priceAxisWidth).toBe(52)
    expect(opts.timeAxisHeight).toBe(20)
    expect(opts.zoomAnchor).toBe('right')
    expect(opts.navigation?.defaultVisibleBars).toBe(36)
    expect(opts.theme?.axisFontSize).toBe(10)
  })

  it('supports desktop visibleBars, linkGroup registration, and alignNonce reset', async () => {
    getHistory.mockResolvedValue({
      status: 'success',
      date: '2026-12-07',
      candles: Array.from({ length: 120 }, (_, i) => ({
        time: 1796636400 + i * 60,
        open: 25700 + (i % 5),
        high: 25710 + (i % 5),
        low: 25695 + (i % 5),
        close: 25705 + (i % 5),
        volume: 0,
      })),
    })

    const fakeLinkGroup = {
      add: vi.fn(),
      remove: vi.fn(),
      members: () => [],
    } as unknown as import('openalgo-charts').LinkGroup

    const { rerender, unmount } = render(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        visibleBars={60}
        linkGroup={fakeLinkGroup}
        alignNonce={0}
      />
    )

    await waitFor(() => {
      expect(chartsList[0]?.setVisibleLogicalRange).toHaveBeenCalledWith({
        from: 62,
        to: 122,
      })
    })
    expect(fakeLinkGroup.add).toHaveBeenCalledWith(chartsList[0])
    expect(
      (chartsList[0].options as { navigation?: { defaultVisibleBars?: number } }).navigation
        ?.defaultVisibleBars
    ).toBe(60)

    chartsList[0].setVisibleLogicalRange.mockClear()
    rerender(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        visibleBars={60}
        linkGroup={fakeLinkGroup}
        alignNonce={1}
      />
    )
    expect(chartsList[0].setVisibleLogicalRange).toHaveBeenCalledWith({
      from: 62,
      to: 122,
    })

    unmount()
    expect(fakeLinkGroup.remove).toHaveBeenCalledWith(chartsList[0])
  })

  it('draws and cleans up Entry, SL, and Target price lines when positionLine updates', async () => {
    getHistory.mockResolvedValueOnce({ status: 'success', date: '2026-12-07', candles: [] })

    const { rerender } = render(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        positionLine={{ entryPrice: 120.5, netQty: 130, sl: 108, target: 145 }}
      />
    )

    await waitFor(() => {
      expect(chartsList[0]?.addPriceLine).toHaveBeenCalledTimes(3)
    })
    expect(chartsList[0].addPriceLine).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'scalp-entry', price: 120.5, badge: 'LONG', qty: 130 })
    )
    expect(chartsList[0].addPriceLine).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: 'scalp-sl',
        price: 108,
        badge: 'SL',
        leftLabel: '-12.50 pts',
      })
    )
    expect(chartsList[0].addPriceLine).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        id: 'scalp-tgt',
        price: 145,
        badge: 'TP',
        leftLabel: '+24.50 pts',
      })
    )

    rerender(
      <ScalpChart symbol="NIFTY15DEC2625800CE" exchange="NFO" interval="1m" positionLine={null} />
    )
    expect(chartsList[0].removePrimitive).toHaveBeenCalledTimes(3)
  })

  it('applies selected theme palette and space-saving mobile axis/volume/legend options', async () => {
    getHistory.mockResolvedValue({ status: 'success', date: '2026-12-07', candles: [] })

    expect(SCALP_THEMES).toHaveLength(6)
    const oled = SCALP_THEMES.find((t) => t.id === 'oled')!

    const view = render(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        compact
        themeId="oled"
        hideTimeAxis
        hideVolume
        hideLegend
        priceAxisWidth={46}
      />
    )

    await waitFor(() => {
      expect(chartsList[0]).toBeDefined()
    })

    const opts = chartsList[0].options as {
      priceAxisWidth?: number
      timeAxisHeight?: number
      theme?: { background?: string; upColor?: string; downColor?: string }
    }
    expect(opts.priceAxisWidth).toBe(46)
    expect(opts.timeAxisHeight).toBe(0)
    expect(opts.theme?.background).toBe(oled.background)
    expect(opts.theme?.upColor).toBe(oled.upColor)
    expect(opts.theme?.downColor).toBe(oled.downColor)

    const volSeries = seriesList.find((s) => s.type === 'histogram')
    expect(volSeries?.applyOptions).toHaveBeenCalledWith({ visible: false })
    expect(view.container.querySelector('.pointer-events-none.absolute.z-10')).toBeNull()

    view.rerender(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        compact
        themeId="emerald"
        hideTimeAxis
        hideVolume={false}
        hideLegend
        priceAxisWidth={46}
      />
    )
    expect(chartsList[0].setTheme).toHaveBeenCalledWith(
      expect.objectContaining({
        background: '#0B0F15',
        upColor: '#10B981',
        downColor: '#F43F5E',
      })
    )
    expect(volSeries?.applyOptions).toHaveBeenLastCalledWith({ visible: true })
  })

  it('preserves candles when toggling hideTimeAxis and linkGroup between 1-Chart and 2-Chart', async () => {
    getHistory.mockResolvedValue({
      status: 'success',
      date: '2026-12-07',
      candles: [
        { time: 1796636400, open: 25700, high: 25710, low: 25695, close: 25705, volume: 0 },
        { time: 1796636460, open: 25705, high: 25720, low: 25700, close: 25715, volume: 0 },
      ],
    })
    const fakeLinkGroup = {
      add: vi.fn(),
      remove: vi.fn(),
      members: () => [],
    } as unknown as import('openalgo-charts').LinkGroup

    const view = render(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        compact
        hideTimeAxis={false}
        linkGroup={null}
      />
    )

    await waitFor(() => {
      const candle0 = seriesList.find((s) => s.type === 'candlestick')
      const lastData = candle0?.setData.mock.calls.at(-1)?.[0] as unknown[]
      expect(lastData).toHaveLength(2)
    })

    // Switching to portrait 2-Chart flips hideTimeAxis=true and attaches linkGroup.
    view.rerender(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        compact
        hideTimeAxis
        linkGroup={fakeLinkGroup}
      />
    )
    const recreatedCandle = seriesList.filter((s) => s.type === 'candlestick').at(-1)
    expect(recreatedCandle?.setData).toHaveBeenCalledWith([
      expect.objectContaining({ open: 25700, close: 25705 }),
      expect.objectContaining({ open: 25705, close: 25715 }),
    ])
    expect(fakeLinkGroup.add).toHaveBeenCalledWith(chartsList.at(-1))

    // Switching back to 1-Chart flips hideTimeAxis=false and removes linkGroup.
    view.rerender(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        compact
        hideTimeAxis={false}
        linkGroup={null}
      />
    )
    const restoredCandle = seriesList.filter((s) => s.type === 'candlestick').at(-1)
    expect(restoredCandle?.setData).toHaveBeenCalledWith([
      expect.objectContaining({ open: 25700, close: 25705 }),
      expect.objectContaining({ open: 25705, close: 25715 }),
    ])
    expect(fakeLinkGroup.remove).toHaveBeenCalled()
  })

  it('supports drag-and-drop SL/TP from Entry, drag-to-modify with guard, and × clear click', async () => {
    getHistory.mockResolvedValue({ status: 'success', date: '2026-12-07', candles: [] })
    mockTickState.data = new Map([
      ['NFO:NIFTY15DEC2625800CE', { data: { ltp: 130, timestamp: 1796636460000 } }],
    ])
    const onUpdateLevels = vi.fn()
    const onClearLevel = vi.fn()
    const onInvalidLevel = vi.fn()

    const view = render(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        positionLine={{ entryPrice: 120, netQty: 130, sl: 110, target: 150, tickSize: 0.05 }}
        onUpdateLevels={onUpdateLevels}
        onClearLevel={onClearLevel}
        onInvalidLevel={onInvalidLevel}
      />
    )

    await waitFor(() => {
      expect(chartsList[0]?.addPriceLine).toHaveBeenCalledTimes(3)
      expect(view.getByText('waiting for live ticks…')).toBeTruthy()
    })
    await act(async () => {})

    const c = chartsList[0]
    expect(c.subscribeDrag).toHaveBeenCalledTimes(1)
    expect(c.subscribeDragCount()).toBe(1)

    // Drag Entry down below LTP (130) -> drops new SL snapped to 0.05 tick.
    c.emit('drag:start', { id: 'scalp-entry', price: 120 })
    c.emit('drag', { id: 'scalp-entry', price: 115.23 })
    c.emit('drag:end', { id: 'scalp-entry', price: 115.23 })
    expect(onUpdateLevels).toHaveBeenLastCalledWith({ sl: 115.25 })

    // Drag Entry above LTP (130) -> drops new Target.
    c.emit('drag:start', { id: 'scalp-entry', price: 120 })
    c.emit('drag:end', { id: 'scalp-entry', price: 145.12 })
    expect(onUpdateLevels).toHaveBeenLastCalledWith({ target: 145.1 })

    // Drag SL past LTP (above 130) -> rejected by direction guard.
    onUpdateLevels.mockClear()
    c.emit('drag:start', { id: 'scalp-sl', price: 110 })
    c.emit('drag:end', { id: 'scalp-sl', price: 135 })
    expect(onUpdateLevels).not.toHaveBeenCalled()
    expect(onInvalidLevel).toHaveBeenCalledTimes(1)

    // Drag SL validly below LTP -> updates SL.
    c.emit('drag:start', { id: 'scalp-sl', price: 110 })
    c.emit('drag', { id: 'scalp-sl', price: 118.43 })
    c.emit('drag:end', { id: 'scalp-sl', price: 118.43 })
    expect(onUpdateLevels).toHaveBeenLastCalledWith({ sl: 118.45 })

    // Drag SL and cancel via Escape / pointercancel -> leaves SL unchanged.
    onUpdateLevels.mockClear()
    c.emit('drag:start', { id: 'scalp-sl', price: 110 })
    c.emit('drag', { id: 'scalp-sl', price: 105 })
    c.emit('drag:cancel', { id: 'scalp-sl' })
    expect(onUpdateLevels).not.toHaveBeenCalled()

    // Clicking × close pill on SL / TP clears the level.
    c.emit('click', { id: 'scalp-sl::close', price: 118.45 })
    c.emit('click', { id: 'scalp-tgt::close', price: 150 })
    expect(onClearLevel).toHaveBeenNthCalledWith(1, 'sl')
    expect(onClearLevel).toHaveBeenNthCalledWith(2, 'target')

    // Closing position manually removes all price lines from chart.
    c.removePrimitive.mockClear()
    view.rerender(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        positionLine={null}
        onUpdateLevels={onUpdateLevels}
        onClearLevel={onClearLevel}
      />
    )
    expect(c.removePrimitive.mock.calls.map((call) => (call[0] as { id?: string })?.id)).toEqual([
      'scalp-entry',
      'scalp-sl',
      'scalp-tgt',
    ])
  })

  it('supports individual per-position Index Spot SL/TP lines for multiple open legs without positionLine', async () => {
    getHistory.mockResolvedValue({ status: 'success', date: '2026-12-07', candles: [] })
    mockTickState.data = new Map([
      ['NSE_INDEX:NIFTY', { data: { ltp: 25700, timestamp: 1796636460000 } }],
    ])
    const onUpdateSpotTrigger = vi.fn()
    const onClearSpotTrigger = vi.fn()
    const onInvalidLevel = vi.fn()

    const ceKey = 'NFO|NIFTY15DEC2625800CE|NRML'
    const peKey = 'NFO|NIFTY15DEC2625900PE|NRML'

    render(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        spotTriggers={[
          { key: ceKey, shortLabel: '25800 CE', high: 25760, low: 25660, bias: 'bullish' },
          { key: peKey, shortLabel: '25900 PE', high: 25800, low: 25600, bias: 'bearish' },
        ]}
        onUpdateSpotTrigger={onUpdateSpotTrigger}
        onClearSpotTrigger={onClearSpotTrigger}
        onInvalidLevel={onInvalidLevel}
      />
    )

    await waitFor(() => {
      expect(chartsList[0]?.addPriceLine).toHaveBeenCalledTimes(4)
    })
    await act(async () => {})

    const c = chartsList[0]
    expect(c.addPriceLine).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: `scalp-idx::${ceKey}::high`,
        leftLabel: '25800 CE · +60.00 pts',
        price: 25760,
        badge: 'TP',
        color: '#4EDEA3',
        cursor: 'ns-resize',
      })
    )
    expect(c.addPriceLine).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        id: `scalp-idx::${peKey}::high`,
        leftLabel: '25900 PE · -100.00 pts',
        price: 25800,
        badge: 'SL',
        color: '#EF4444',
        cursor: 'ns-resize',
      })
    )

    // Invalid drop: PE upper SL dragged below Spot LTP (25700) -> rejected.
    c.emit('drag:start', { id: `scalp-idx::${peKey}::high`, price: 25800 })
    c.emit('drag:end', { id: `scalp-idx::${peKey}::high`, price: 25650 })
    expect(onUpdateSpotTrigger).not.toHaveBeenCalled()
    expect(onInvalidLevel).toHaveBeenCalledTimes(1)

    // Valid drop: PE upper SL dragged to 25842.13 -> updates live points label and snaps to 0.05.
    c.emit('drag:start', { id: `scalp-idx::${peKey}::high`, price: 25800 })
    c.emit('drag', { id: `scalp-idx::${peKey}::high`, price: 25842.13 })
    const peHighLine = c.addPriceLine.mock.results[2]?.value as { setLeftLabel: ReturnType<typeof vi.fn> }
    expect(peHighLine.setLeftLabel).toHaveBeenLastCalledWith('25900 PE · -142.15 pts')
    c.emit('drag:end', { id: `scalp-idx::${peKey}::high`, price: 25842.13 })
    expect(onUpdateSpotTrigger).toHaveBeenLastCalledWith(peKey, { high: 25842.15 })

    // Valid drop: CE lower SL dragged to 25620.02 -> targets CE only.
    c.emit('drag:start', { id: `scalp-idx::${ceKey}::low`, price: 25660 })
    c.emit('drag:end', { id: `scalp-idx::${ceKey}::low`, price: 25620.02 })
    expect(onUpdateSpotTrigger).toHaveBeenLastCalledWith(ceKey, { low: 25620 })

    // Clicking × close pill clears each leg's trigger independently.
    c.emit('click', { id: `scalp-idx::${peKey}::high::close`, price: 25842.15 })
    c.emit('click', { id: `scalp-idx::${ceKey}::low::close`, price: 25620 })
    expect(onClearSpotTrigger).toHaveBeenNthCalledWith(1, peKey, 'high')
    expect(onClearSpotTrigger).toHaveBeenNthCalledWith(2, ceKey, 'low')
  })

  it('renders Spot Auto-Entry 3-line setup, validates CE vs PE Pre-SL/TP drags, supports click-to-place and × close pills', async () => {
    getHistory.mockResolvedValue({ status: 'success', date: '2026-12-07', candles: [] })
    mockTickState.data = new Map([
      ['NSE_INDEX:NIFTY', { data: { ltp: 25700, timestamp: 1796636460000 } }],
    ])
    const onUpdateSpotEntry = vi.fn()
    const onClearSpotEntry = vi.fn()
    const onInvalidLevel = vi.fn()
    const onPickEntryPrice = vi.fn()

    const { rerender } = render(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        spotEntries={[
          {
            entryId: 'se_ce_1',
            optionType: 'CE',
            lots: 2,
            triggerPrice: 25750,
            triggerDir: 'above',
            slPrice: 25720,
            tpPrice: 25810,
          },
          {
            entryId: 'se_pe_1',
            optionType: 'PE',
            lots: 1,
            triggerPrice: 25650,
            triggerDir: 'below',
            slPrice: 25680,
            tpPrice: 25590,
          },
        ]}
        onUpdateSpotEntry={onUpdateSpotEntry}
        onClearSpotEntry={onClearSpotEntry}
        onInvalidLevel={onInvalidLevel}
        armedEntryPick
        onPickEntryPrice={onPickEntryPrice}
      />
    )

    await waitFor(() => {
      expect(chartsList[0]?.addPriceLine).toHaveBeenCalledTimes(6)
    })
    await act(async () => {})

    const c = chartsList[0]
    expect(c.addPriceLine).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: 'scalp-ent::se_ce_1::entry',
        leftLabel: '2L ATM CE',
        badge: 'BUY CE ≥',
        price: 25750,
        color: '#38BDF8',
        cursor: 'ns-resize',
      })
    )
    expect(c.addPriceLine).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: 'scalp-ent::se_ce_1::sl',
        badge: 'PRE SL',
        leftLabel: '2L ATM CE · -30.00 pts',
        price: 25720,
        color: '#EF4444',
      })
    )
    expect(c.addPriceLine).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        id: 'scalp-ent::se_ce_1::tp',
        badge: 'PRE TP',
        leftLabel: '2L ATM CE · +60.00 pts',
        price: 25810,
        color: '#4EDEA3',
      })
    )

    // Invalid CE Pre-SL dragged above Entry (25750) -> rejected
    c.emit('drag:start', { id: 'scalp-ent::se_ce_1::sl', price: 25720 })
    c.emit('drag:end', { id: 'scalp-ent::se_ce_1::sl', price: 25780 })
    expect(onUpdateSpotEntry).not.toHaveBeenCalled()
    expect(onInvalidLevel).toHaveBeenCalledTimes(1)

    // Invalid PE Pre-TP dragged above Entry (25650) -> rejected
    c.emit('drag:start', { id: 'scalp-ent::se_pe_1::tp', price: 25590 })
    c.emit('drag:end', { id: 'scalp-ent::se_pe_1::tp', price: 25670 })
    expect(onUpdateSpotEntry).not.toHaveBeenCalled()
    expect(onInvalidLevel).toHaveBeenCalledTimes(2)

    // Valid CE entry dragged to 25763.12 (above LTP 25700) -> snapped & updates entry
    c.emit('drag:start', { id: 'scalp-ent::se_ce_1::entry', price: 25750 })
    c.emit('drag:end', { id: 'scalp-ent::se_ce_1::entry', price: 25763.12 })
    expect(onUpdateSpotEntry).toHaveBeenLastCalledWith('se_ce_1', {
      triggerPrice: 25763.1,
      triggerDir: 'above',
    })

    // Valid PE Pre-SL dragged to 25695.03 -> snapped & updates slPrice
    c.emit('drag:start', { id: 'scalp-ent::se_pe_1::sl', price: 25680 })
    c.emit('drag:end', { id: 'scalp-ent::se_pe_1::sl', price: 25695.03 })
    expect(onUpdateSpotEntry).toHaveBeenLastCalledWith('se_pe_1', {
      slPrice: 25695.05,
    })

    // Armed click-to-place triggers snapped price callback when clicking empty chart space
    c.emit('click', { price: 25731.48 })
    expect(onPickEntryPrice).toHaveBeenCalledWith(25731.5)

    // × close pill clears each level while entries are active
    c.emit('click', { id: 'scalp-ent::se_ce_1::sl::close', price: 25720 })
    c.emit('click', { id: 'scalp-ent::se_pe_1::entry::close', price: 25650 })
    expect(onClearSpotEntry).toHaveBeenNthCalledWith(1, 'se_ce_1', 'sl')
    expect(onClearSpotEntry).toHaveBeenNthCalledWith(2, 'se_pe_1', 'entry')

    // Disarming click-to-place stops invoking onPickEntryPrice
    onPickEntryPrice.mockClear()
    rerender(
      <ScalpChart
        symbol="NIFTY"
        exchange="NSE_INDEX"
        interval="1m"
        spotEntries={[]}
        armedEntryPick={false}
        onPickEntryPrice={onPickEntryPrice}
      />
    )
    c.emit('click', { price: 25740 })
    expect(onPickEntryPrice).not.toHaveBeenCalled()
  })

  it('activates eraser via setEraser(true) instead of setTool("eraser") and clears cleanly', () => {
    let erasing = false
    let currentTool: string | null = 'rectangle'
    const ctrl = {
      activeTool: () => currentTool,
      setTool: vi.fn((t: string | null) => {
        currentTool = t
      }),
      erasing: () => erasing,
      setEraser: vi.fn((on: boolean) => {
        erasing = on
        if (on) currentTool = null
      }),
    }

    applyScalpDrawTool(ctrl, 'eraser')
    expect(ctrl.setTool).not.toHaveBeenCalledWith('eraser')
    expect(ctrl.setEraser).toHaveBeenCalledWith(true)
    expect(ctrl.erasing()).toBe(true)

    applyScalpDrawTool(ctrl, 'vertical-points')
    expect(ctrl.setEraser).toHaveBeenLastCalledWith(false)
    expect(ctrl.setTool).toHaveBeenLastCalledWith('vertical-points')

    applyScalpDrawTool(ctrl, 'eraser')
    applyScalpDrawTool(ctrl, null)
    expect(ctrl.setEraser).toHaveBeenLastCalledWith(false)
    expect(ctrl.erasing()).toBe(false)
    expect(ctrl.activeTool()).toBe(null)
  })

  it('switches NFO series to scalp-volume-candle independent of hideVolume while keeping NSE_INDEX candlestick', async () => {
    getHistory.mockResolvedValue({ status: 'success', date: '2026-12-07', candles: [] })

    const view = render(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        hideVolume
        volumeCandles
      />
    )
    await waitFor(() => {
      expect(chartsList[0]).toBeDefined()
    })

    const candleSeries = seriesList.find((s) => s.type === 'candlestick')
    expect(chartsList[0].setSeriesType).toHaveBeenCalledWith(candleSeries, 'scalp-volume-candle')
    expect(candleSeries?.applyOptions).toHaveBeenCalledWith(
      expect.objectContaining({ scalpVolKey: expect.stringMatching(/^svc-\d+$/) })
    )

    view.rerender(
      <ScalpChart
        symbol="NIFTY15DEC2625800CE"
        exchange="NFO"
        interval="1m"
        hideVolume={false}
        volumeCandles={false}
      />
    )
    expect(chartsList[0].setSeriesType).toHaveBeenLastCalledWith(candleSeries, 'candlestick')

    seriesList.length = 0
    chartsList.length = 0
    render(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" volumeCandles />)
    await waitFor(() => {
      expect(chartsList[0]).toBeDefined()
    })
    expect(chartsList[0].setSeriesType).not.toHaveBeenCalledWith(
      expect.anything(),
      'scalp-volume-candle'
    )
  })

  it('parses naive YYYY-MM-DD HH:MM:SS as IST and keeps rendering live ticks after history error', async () => {
    const expectedDec07 = Math.floor((Date.UTC(2026, 11, 7, 10, 8, 45) - 19800 * 1000) / 1000)
    expect(parseTickEpochSec('2026-12-07 10:08:45')).toBe(expectedDec07)

    getHistory.mockResolvedValueOnce({ status: 'error', message: 'History unsupported' })
    const view = render(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" />)
    await waitFor(() => {
      expect(chartsList[0]).toBeDefined()
    })

    const candleSeries = seriesList.find((s) => s.type === 'candlestick')
    mockTickState.data.set('NSE_INDEX:NIFTY', {
      data: { ltp: 25925, timestamp: Date.now(), volume: 0 },
    })
    view.rerender(<ScalpChart symbol="NIFTY" exchange="NSE_INDEX" interval="1m" />)
    await waitFor(() => {
      expect(candleSeries?.update).toHaveBeenCalledWith(expect.objectContaining({ close: 25925 }))
    })
  })
})
