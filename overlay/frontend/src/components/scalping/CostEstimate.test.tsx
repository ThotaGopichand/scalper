import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CostEstimate } from './CostEstimate'

const mocks = vi.hoisted(() => ({
  getCachedData: vi.fn(),
  getQuotes: vi.fn(),
  apiKey: 'test-key',
}))

vi.mock('@/lib/MarketDataManager', () => ({
  MarketDataManager: {
    getInstance: () => ({
      getCachedData: mocks.getCachedData,
    }),
  },
}))

vi.mock('@/api/trading', () => ({
  tradingApi: {
    getQuotes: mocks.getQuotes,
  },
}))

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (sel: (s: { apiKey: string }) => string) => sel({ apiKey: mocks.apiKey }),
}))

describe('CostEstimate', () => {
  beforeEach(() => {
    mocks.getCachedData.mockReset()
    mocks.getQuotes.mockReset()
  })

  it('snapshots cost from fresh cache on mount and recalculates when qty changes without refetching', () => {
    mocks.getCachedData.mockReturnValue({
      data: { ltp: 100 },
      lastUpdate: Date.now(),
    })

    const { rerender } = render(
      <CostEstimate symbol="NIFTY08DEC2625700CE" exchange="NFO" qty={75} decimals={0} />
    )
    expect(screen.getByRole('button').textContent).toContain('Cost: ₹7,500')
    expect(mocks.getQuotes).not.toHaveBeenCalled()

    rerender(<CostEstimate symbol="NIFTY08DEC2625700CE" exchange="NFO" qty={150} decimals={0} />)
    expect(screen.getByRole('button').textContent).toContain('Cost: ₹15,000')
    expect(mocks.getQuotes).not.toHaveBeenCalled()
  })

  it('updates on switchKey change and on manual tap/click', async () => {
    mocks.getCachedData.mockReturnValue(undefined)
    mocks.getQuotes
      .mockResolvedValueOnce({ status: 'success', data: { ltp: 110 } })
      .mockResolvedValueOnce({ status: 'success', data: { ltp: 125 } })
      .mockResolvedValueOnce({ status: 'success', data: { ltp: 140 } })

    const { rerender } = render(
      <CostEstimate
        symbol="NIFTY08DEC2625700CE"
        exchange="NFO"
        qty={75}
        switchKey="CE:25700"
        decimals={0}
      />
    )
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('Cost: ₹8,250'))

    rerender(
      <CostEstimate
        symbol="NIFTY08DEC2625700CE"
        exchange="NFO"
        qty={75}
        switchKey="PE:25700"
        decimals={0}
      />
    )
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('Cost: ₹9,375'))

    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('Cost: ₹10,500'))
  })
})
