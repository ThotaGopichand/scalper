import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scalpingApi } from '@/api/scalping'
import { halfLabel } from '@/lib/scalpingBooks'
import { ExecutionBar } from './ExecutionBar'

vi.mock('@/api/scalping', () => ({ scalpingApi: { emergency: vi.fn() } }))
vi.mock('@/utils/toast', () => ({ showToast: { info: vi.fn() } }))
function setup() {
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
  }
  render(<ExecutionBar {...props} />)
  return props
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
describe('execution controls', () => {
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
