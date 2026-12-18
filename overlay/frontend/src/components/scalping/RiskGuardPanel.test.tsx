import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RiskGuardDrawerSection, RiskLockBanner } from './RiskGuardPanel'
import type { ScalpingRiskGuardState } from '@/types/scalping'

const baseRisk: ScalpingRiskGuardState = {
  trade_date: '2026-12-18',
  mode: 'live',
  opening_capital: 100000,
  max_trade_loss_pct: 2,
  reset_win_pct: 2,
  streak_limit: 3,
  max_daily_loss_pct: 20,
  first_trade_placed: false,
  consecutive_losses: 0,
  realized_pnl: 0,
  unrealized_pnl: 0,
  daily_pnl: 0,
  daily_loss_limit: -20000,
  trade_loss_threshold: -2000,
  trade_reset_threshold: 2000,
  is_locked: false,
  lock_reason: null,
  locked_at: null,
}

describe('RiskGuardPanel', () => {
  it('renders Edit Rules only before first trade of the day and hides editor once rules lock', async () => {
    const onSave = vi.fn().mockResolvedValue(baseRisk)
    const { rerender } = render(
      <RiskGuardDrawerSection riskGuard={baseRisk} onSaveConfig={onSave} />
    )

    expect(screen.getByText(/Cap ₹1,00,000/)).toBeTruthy()
    expect(screen.getByText('0/3')).toBeTruthy()

    const editBtn = screen.getByRole('button', { name: 'Edit Rules' })
    fireEvent.click(editBtn)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))

    rerender(
      <RiskGuardDrawerSection
        riskGuard={{ ...baseRisk, first_trade_placed: true, consecutive_losses: 2 }}
        onSaveConfig={onSave}
      />
    )
    expect(screen.queryByRole('button', { name: 'Edit Rules' })).toBeNull()
    expect(screen.getByText('Rules Locked')).toBeTruthy()
    expect(screen.getByText('2/3')).toBeTruthy()
  })

  it('renders Locked Today status and RiskLockBanner when account is locked', () => {
    const lockedState: ScalpingRiskGuardState = {
      ...baseRisk,
      first_trade_placed: true,
      consecutive_losses: 3,
      is_locked: true,
      lock_reason: '3 consecutive losses >= 2% of capital',
    }

    render(
      <>
        <RiskLockBanner riskGuard={lockedState} />
        <RiskGuardDrawerSection riskGuard={lockedState} onSaveConfig={vi.fn()} />
      </>
    )

    expect(screen.getByRole('alert').textContent).toContain('TRADING LOCKED TODAY')
    expect(screen.getByText('Locked Today')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit Rules' })).toBeNull()
  })
})
