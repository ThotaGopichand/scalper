import type { ScalpingPositionRow } from '@/types/scalping'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scalpingApi } from '@/api/scalping'
import { halfLabel } from '@/lib/scalpingBooks'
import { ExecutionBar } from './ExecutionBar'

vi.mock('@/api/scalping', () => ({ scalpingApi: { emergency: vi.fn() } }))
vi.mock('@/utils/toast', () => ({ showToast: { info: vi.fn() } }))
const openCeRow: ScalpingPositionRow = {
  symbol: 'NIFTY15DEC2625800CE',
  exchange: 'NFO',
  product: 'NRML',
  side: 'BUY',
  netQty: 130,
  ltp: 135,
  sl: 112,
  target: 165,
  trailingStep: null,
  realizedPnl: 0,
  unrealizedPnl: 1950,
  totalPnl: 1950,
  avgPrice: 120,
  buyQty: 130,
  buyAvg: 120,
  sellQty: 0,
  sellAvg: 0,
}

function setup(overrides: Partial<React.ComponentProps<typeof ExecutionBar>> = {}) {
  const props = {
    rows: [],
    risk: null,
    unavailable: true,
    mode: 'analyze',
    entries: [],
    busy: false,
    onHalf: vi.fn(),
    onBE: vi.fn(),
    onExit: vi.fn(),
    lotSize: vi.fn(),
    onCancel: vi.fn(),
    onRefresh: vi.fn(),
    armed: true,
    onDisarm: vi.fn(),
    warning: '',
    pending: [],
    feed: 'WS',
    orderMs: null,
    slip: '',
    trades: [],
    ...overrides,
  }
  render(<ExecutionBar {...props} />)
  return props
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
describe('execution controls', () => {
  it('keeps leg actions collapsed until requested and shows the saved protection', () => {
    const props = setup({ rows: [openCeRow] })
    const expand = screen.getByRole('button', { name: /1 open/ })
    expect(expand.textContent).toContain('SL 112 · TP 165')
    expect(screen.queryByText('Exit leg')).toBeNull()
    fireEvent.click(expand)
    expect(screen.getByText('Exit leg')).toBeTruthy()
    fireEvent.click(expand)
    expect(screen.queryByText('Exit leg')).toBeNull()
    expect(props.onExit).not.toHaveBeenCalled()
  })
  it('keeps missing protection, pending changes and feed loss visible in Zen mode', () => {
    setup({
      compact: true,
      zenTools: <button type="button">Show tools</button>,
      mode: 'live',
      feed: 'Offline',
      unavailable: false,
      pending: ['Saving target'],
      rows: [{ ...openCeRow, sl: null }],
    })
    expect(screen.getByText('LIVE')).toBeTruthy()
    const warning = screen.getByRole('status').textContent
    expect(warning).toContain('Saving target')
    expect(warning).toContain('1 open without SL')
    expect(warning).toContain('Check price feed')
    expect(screen.getByRole('button', { name: 'Pause & exit' })).toBeTruthy()
  })
  it('lets a compact user expand and dismiss the entry and fill details', () => {
    setup({ compact: true, orderMs: 135 })
    const auto = screen.getByRole('button', { name: /Auto 0/ })
    fireEvent.click(auto)
    expect(screen.getByText('No active entries or fills today')).toBeTruthy()
    fireEvent.click(auto)
    expect(screen.queryByText('No active entries or fills today')).toBeNull()
  })
  it('labels the actual number of whole lots closed', () => {
    expect(halfLabel(195, 65)).toBe('Exit 1 of 3 lots')
    expect(halfLabel(-260, 65)).toBe('Exit 2 of 4 lots')
  })
  it('keeps sandbox and the feed distinct and requires confirmation', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const props = setup()
    expect(screen.getByText('Orders · Sandbox')).toBeTruthy()
    expect(screen.getByText(/Feed · WS/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pause & exit' }))
    expect(scalpingApi.emergency).not.toHaveBeenCalled()
    expect(props.onDisarm).not.toHaveBeenCalled()
  })
  it('disarms manual orders but never reports an unconfirmed pause as successful', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(scalpingApi.emergency).mockRejectedValueOnce(new Error('offline'))
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Pause & exit' }))
    expect(props.onDisarm).toHaveBeenCalled()
    expect(scalpingApi.emergency).toHaveBeenCalledWith('analyze', false)
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalled())
    expect(screen.getByText(/Emergency action unconfirmed/)).toBeTruthy()
    expect(screen.queryByText('Resume entries')).toBeNull()
  })
})
