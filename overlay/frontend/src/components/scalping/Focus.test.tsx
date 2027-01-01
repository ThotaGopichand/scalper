import { render, screen, fireEvent } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { TradeGuard, TicketCost, positionContract } from './Focus'
import type { ScalpingPositionRow } from '@/types/scalping'

vi.mock('@/stores/authStore', () => ({ useAuthStore: () => 'mock-key' }))
vi.mock('@/api/trading', () => ({ tradingApi: { getQuotes: vi.fn() } }))
import { tradingApi } from '@/api/trading'
it('loads the premium automatically, rescales lots locally and retries on tap', async () => {
  const get = vi.mocked(tradingApi.getQuotes)
  get
    .mockResolvedValueOnce({ status: 'success', data: { ltp: 120 } } as Awaited<
      ReturnType<typeof get>
    >)
    .mockRejectedValueOnce(new Error('offline'))
  const props = { symbol: 'NIFTY29DEC2625000CE', side: 'CE', exchange: 'NFO' }
  const view = render(<TicketCost {...props} qty={65} />)
  expect(await screen.findByText('Est. ₹7,800')).toBeTruthy()
  expect(get).toHaveBeenCalledWith('mock-key', props.symbol, 'NFO')
  view.rerender(<TicketCost {...props} qty={130} />)
  expect(get).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Est. ₹15,600'))
  expect(await screen.findByText('Retry cost')).toBeTruthy()
})
it('ignores a delayed response for a previous strike', async () => {
  const get = vi.mocked(tradingApi.getQuotes).mockReset()
  type Result = Awaited<ReturnType<typeof get>>
  let resolve!: (r: Result) => void
  get
    .mockImplementationOnce(
      () =>
        new Promise<Result>((done) => {
          resolve = done
        })
    )
    .mockResolvedValueOnce({ status: 'success', data: { ltp: 100 } } as Result)
  const view = render(<TicketCost qty={65} exchange="NFO" side="PE" symbol="NIFTY29DEC2625000PE" />)
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1))
  view.rerender(<TicketCost qty={65} exchange="NFO" side="PE" symbol="NIFTY29DEC2625050PE" />)
  expect(await screen.findByText('Est. ₹6,500')).toBeTruthy()
  resolve({ status: 'success', data: { ltp: 200 } } as Result)
  await Promise.resolve()
  expect(screen.getByText('Est. ₹6,500')).toBeTruthy()
})
it('keeps position controls scoped to the expanded leg and disables duplicate exits', () => {
  const row = {
    exchange: 'NFO',
    symbol: 'NIFTY29DEC2625000CE',
    product: 'NRML',
    netQty: 130,
    avgPrice: 120,
    ltp: 129,
    unrealizedPnl: 1170,
  } as ScalpingPositionRow
  const actions = {
    onEditSL: vi.fn(),
    onBreakevenSL: vi.fn(),
    onCloseHalf: vi.fn(),
    onCloseRow: vi.fn(),
    lotSizeForRow: () => 65,
  }
  const props = { actions, books: vi.fn(), shield: vi.fn(), enabled: true, count: 0, rows: [row] }
  const view = render(<TradeGuard {...props} />)
  expect(screen.getByText('Open P&L +₹1,170.00')).toBeTruthy()
  expect(screen.queryByText('Square Off')).toBeNull()
  fireEvent.click(screen.getByText(row.symbol))
  fireEvent.click(screen.getByText('Set SL/TP'))
  expect(actions.onEditSL).toHaveBeenCalledWith(row)
  fireEvent.click(screen.getByText('BE'))
  expect(actions.onBreakevenSL).toHaveBeenCalledWith(row)
  fireEvent.click(screen.getByTitle('Exit half of open lots'))
  expect(actions.onCloseHalf).toHaveBeenCalledWith(row)
  view.rerender(<TradeGuard {...props} actions={{ ...actions, closingAll: true }} />)
  fireEvent.click(screen.getByText('Closing...'))
  expect(actions.onCloseRow).not.toHaveBeenCalled()
  view.rerender(<TradeGuard {...props} rows={[{ ...row, netQty: 65, ltp: 100 }]} />)
  expect(screen.queryByTitle('Exit half of open lots')).toBeNull()
  expect(screen.queryByText('BE')).toBeNull()
  view.rerender(
    <TradeGuard {...props} rows={[row, { ...row, symbol: 'PE', unrealizedPnl: -1300 }]} />
  )
  expect(screen.getByText('Open P&L -₹130.00')).toBeTruthy()
  expect(screen.getByText('Open P&L -₹1,300.00')).toBeTruthy()
  view.rerender(<TradeGuard {...props} rows={[{ ...row, ltp: 0 }]} />)
  expect(screen.getAllByText('Open P&L —')).toHaveLength(2)
})

it('matches each position by contract including expiry, side and exchange', () => {
  const ce = { symbol: 'NIFTY29DEC2625000CE' },
    pe = { symbol: 'NIFTY29DEC2625000PE' }
  const charts = { exchange: 'NFO', chain: [{ ce, pe, strike: 25000 }] } as Parameters<
    typeof positionContract
  >[1]
  expect(positionContract({ ...ce, exchange: 'NFO' }, charts)).toEqual({
    side: 'CE',
    strike: '25000',
  })
  expect(positionContract({ ...pe, exchange: 'NFO' }, charts)).toEqual({
    side: 'PE',
    strike: '25000',
  })
  expect(positionContract({ ...pe, exchange: 'BFO' }, charts)).toBeNull()
  expect(positionContract({ symbol: 'NIFTY22DEC2625000PE', exchange: 'NFO' }, charts)).toBeNull()
})
