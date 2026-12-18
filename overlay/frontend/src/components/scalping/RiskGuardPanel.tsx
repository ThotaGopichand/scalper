/**
 * RiskGuardPanel — read-only lock banner + drawer summary/pre-trade rule settings.
 * Rules lock automatically on the backend after the first trade of the day;
 * once locked, no frontend action can unlock or raise limits.
 */
import { useState } from 'react'
import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ScalpingRiskGuardState } from '@/types/scalping'
import { showToast } from '@/utils/toast'

export function RiskLockBanner({
  riskGuard,
  compact = false,
}: {
  riskGuard: ScalpingRiskGuardState | null | undefined
  compact?: boolean
}) {
  if (!riskGuard?.is_locked) return null
  return (
    <div
      role="alert"
      className={`shrink-0 border-b border-[#EF4444]/60 bg-[#410002] text-[#FFDAD6] ${
        compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
      } flex items-center justify-center gap-2 font-medium`}
    >
      <Lock className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
      <span className="truncate">
        <strong>TRADING LOCKED TODAY:</strong>{' '}
        {riskGuard.lock_reason || 'Daily risk limit reached'} · Exits remain active
      </span>
    </div>
  )
}

export function RiskGuardDrawerSection({
  riskGuard,
  onSaveConfig,
}: {
  riskGuard: ScalpingRiskGuardState | null | undefined
  onSaveConfig?: (cfg: {
    max_trade_loss_pct?: number
    reset_win_pct?: number
    streak_limit?: number
    max_daily_loss_pct?: number
  }) => Promise<unknown>
}) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tradeLossPct, setTradeLossPct] = useState('2')
  const [resetWinPct, setResetWinPct] = useState('2')
  const [streakLimit, setStreakLimit] = useState('3')
  const [dailyLossPct, setDailyLossPct] = useState('20')

  if (!riskGuard) return null

  const capLabel =
    riskGuard.opening_capital > 0
      ? `₹${Math.round(riskGuard.opening_capital).toLocaleString('en-IN')}`
      : 'Syncing…'
  const rulesEditable =
    Boolean(onSaveConfig) && !riskGuard.is_locked && !riskGuard.first_trade_placed

  const openEditor = () => {
    setTradeLossPct(String(riskGuard.max_trade_loss_pct))
    setResetWinPct(String(riskGuard.reset_win_pct))
    setStreakLimit(String(riskGuard.streak_limit))
    setDailyLossPct(String(riskGuard.max_daily_loss_pct))
    setEditing(true)
  }

  const handleSave = async () => {
    if (!onSaveConfig) return
    setSaving(true)
    try {
      await onSaveConfig({
        max_trade_loss_pct: Number(tradeLossPct),
        reset_win_pct: Number(resetWinPct),
        streak_limit: Math.round(Number(streakLimit)),
        max_daily_loss_pct: Number(dailyLossPct),
      })
      setEditing(false)
      showToast.success('Risk limits updated (will lock on 1st trade)', 'orders')
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string }
      showToast.error(err.response?.data?.message || err.message || 'Update failed', 'orders')
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className={`border-b border-[#2D3137] px-4 py-2 text-[11px] ${
        riskGuard.is_locked ? 'bg-[#410002]/60' : 'bg-[#10141A]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-mono">
          {riskGuard.is_locked ? (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#4EDEA3]" />
          )}
          <span className="font-semibold text-[#DFE2EB]">Risk Guard</span>
          <span className="text-[#86948A]">· Cap {capLabel}</span>
        </div>

        {riskGuard.is_locked ? (
          <span className="inline-flex items-center gap-1 rounded bg-[#93000A] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#FFDAD6]">
            <Lock className="h-2.5 w-2.5" />
            Locked Today
          </span>
        ) : riskGuard.first_trade_placed ? (
          <span
            title="Rules cannot be loosened after the first trade of the day"
            className="inline-flex items-center gap-1 rounded border border-[#FFB95F]/40 bg-[#2A1700]/70 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#FFB95F]"
          >
            <Lock className="h-2.5 w-2.5" />
            Rules Locked
          </span>
        ) : rulesEditable && !editing ? (
          <button
            type="button"
            onClick={openEditor}
            className="rounded border border-[#2D3137] bg-[#1C2026] px-1.5 py-0.5 font-mono text-[10px] text-[#86948A] hover:text-[#DFE2EB]"
          >
            Edit Rules
          </button>
        ) : null}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-[#86948A]">
        <span>
          Loss Streak:{' '}
          <strong
            className={
              riskGuard.consecutive_losses >= riskGuard.streak_limit
                ? 'text-[#EF4444]'
                : riskGuard.consecutive_losses > 0
                  ? 'text-[#FFB95F]'
                  : 'text-[#4EDEA3]'
            }
          >
            {riskGuard.consecutive_losses}/{riskGuard.streak_limit}
          </strong>{' '}
          (≥{riskGuard.max_trade_loss_pct}% · reset +{riskGuard.reset_win_pct}%)
        </span>
        <span>
          Daily Cap: <strong className="text-[#DFE2EB]">-{riskGuard.max_daily_loss_pct}%</strong>
          {riskGuard.daily_loss_limit < 0
            ? ` (₹${Math.abs(Math.round(riskGuard.daily_loss_limit)).toLocaleString('en-IN')})`
            : ''}
        </span>
      </div>

      {riskGuard.is_locked && riskGuard.lock_reason && (
        <div className="mt-1 font-mono text-[10px] text-[#FFB4AB]">{riskGuard.lock_reason}</div>
      )}

      {editing && rulesEditable && (
        <div className="mt-2 grid grid-cols-2 gap-1.5 rounded border border-[#2D3137] bg-[#181C22] p-2">
          <label className="flex flex-col gap-0.5 font-mono text-[9px] text-[#86948A]">
            Trade Loss %
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="20"
              value={tradeLossPct}
              onChange={(e) => setTradeLossPct(e.target.value)}
              className="rounded border border-[#2D3137] bg-[#10141A] px-1.5 py-0.5 text-[11px] text-[#DFE2EB]"
            />
          </label>
          <label className="flex flex-col gap-0.5 font-mono text-[9px] text-[#86948A]">
            Reset Win %
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="20"
              value={resetWinPct}
              onChange={(e) => setResetWinPct(e.target.value)}
              className="rounded border border-[#2D3137] bg-[#10141A] px-1.5 py-0.5 text-[11px] text-[#DFE2EB]"
            />
          </label>
          <label className="flex flex-col gap-0.5 font-mono text-[9px] text-[#86948A]">
            Streak Limit
            <input
              type="number"
              step="1"
              min="1"
              max="10"
              value={streakLimit}
              onChange={(e) => setStreakLimit(e.target.value)}
              className="rounded border border-[#2D3137] bg-[#10141A] px-1.5 py-0.5 text-[11px] text-[#DFE2EB]"
            />
          </label>
          <label className="flex flex-col gap-0.5 font-mono text-[9px] text-[#86948A]">
            Daily Cap %
            <input
              type="number"
              step="1"
              min="1"
              max="50"
              value={dailyLossPct}
              onChange={(e) => setDailyLossPct(e.target.value)}
              className="rounded border border-[#2D3137] bg-[#10141A] px-1.5 py-0.5 text-[11px] text-[#DFE2EB]"
            />
          </label>
          <div className="col-span-2 flex justify-end gap-1.5 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditing(false)}
              className="h-6 border-[#2D3137] bg-[#10141A] px-2 text-[10px] text-[#DFE2EB]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-6 bg-[#10B981] px-2 text-[10px] font-bold text-[#002113]"
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
