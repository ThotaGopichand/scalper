import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DEFAULT_GAMEPAD_BINDINGS } from '@/lib/scalpingGamepad'
import type { ScalpingRiskGuardState } from '@/types/scalping'
import { RiskLockBanner } from './RiskGuardPanel'
import { ScalpingGuideDialog } from './ScalpingGuideDialog'

const baseRisk: ScalpingRiskGuardState = {
  trade_date: '2026-12-18',
  mode: 'live',
  opening_capital: 100000,
  max_trade_loss_pct: 2,
  reset_win_pct: 2,
  streak_limit: 3,
  max_daily_loss_pct: 20,
  first_trade_placed: true,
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

describe('RiskLockBanner', () => {
  it('stays hidden during normal trading and appears only when locked', () => {
    const { container, rerender } = render(<RiskLockBanner riskGuard={baseRisk} />)
    expect(container.firstChild).toBeNull()

    rerender(
      <RiskLockBanner
        riskGuard={{
          ...baseRisk,
          consecutive_losses: 3,
          is_locked: true,
          lock_reason: '3 consecutive losses >= 2% of capital',
        }}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('TRADING LOCKED TODAY')
    expect(screen.getByRole('alert').textContent).toContain('3 consecutive losses >= 2% of capital')
  })
})

describe('ScalpingGuideDialog', () => {
  it('displays Risk Guard rules, live thresholds, keyboard shortcuts, and controller bindings', () => {
    render(
      <ScalpingGuideDialog
        open
        onOpenChange={() => {}}
        riskGuard={{ ...baseRisk, consecutive_losses: 1 }}
        bindings={DEFAULT_GAMEPAD_BINDINGS}
      />
    )
    expect(screen.getByText(/ACTIVE · Streak 1\/3/)).toBeTruthy()
    expect(screen.getByText('Open Positions')).toBeTruthy()
    expect(screen.getByText('Open Capital, Buying Power & Charges')).toBeTruthy()
    expect(screen.getByText('Find workspace tools')).toBeTruthy()
    expect(screen.getByText(/canceling all broker orders across strategies/)).toBeTruthy()
    expect(screen.getByText(/can open a short position/)).toBeTruthy()
    expect(screen.getByText('Toggle Positions Drawer')).toBeTruthy()
  })
})
