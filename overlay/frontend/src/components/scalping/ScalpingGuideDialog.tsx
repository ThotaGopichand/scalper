import { Gamepad2, Keyboard, Lock, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  formatGamepadButton,
  type GamepadBindings,
  getGamepadActionMeta,
} from '@/lib/scalpingGamepad'
import type { ScalpingRiskGuardState } from '@/types/scalping'

interface ScalpingGuideDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  riskGuard?: ScalpingRiskGuardState | null
  bindings?: GamepadBindings
  onOpenGamepadConfig?: () => void
  compact?: boolean
}

const KEYBOARD_GROUPS: Array<{
  title: string
  items: Array<{ keys: string; desc: string }>
}> = [
  {
    title: 'Fast Order Execution',
    items: [
      { keys: '↑ / ↓', desc: 'Buy / sell call, or buy / sell a single instrument' },
      { keys: '→ / ←', desc: 'Buy / sell put' },
      { keys: 'F6', desc: 'Exit scalper positions' },
      { keys: 'F7', desc: 'Confirm canceling all broker orders across strategies' },
    ],
  },
  {
    title: 'Positions, Books & Capital',
    items: [
      { keys: 'Ctrl / ⌘ K', desc: 'Find workspace tools' },
      { keys: 'P', desc: 'Open Positions' },
      { keys: 'O', desc: 'Open Orders' },
      { keys: 'T', desc: 'Open Trades & Scorecard' },
      { keys: 'C', desc: 'Open Capital, Buying Power & Charges' },
    ],
  },
  {
    title: 'Charts & Controls',
    items: [
      { keys: '+ / -', desc: 'Increase / Decrease Lots (or Equity Qty)' },
      { keys: '1 / 2 / 3', desc: 'Switch chart timeframe (1m / 5m / 15m)' },
      { keys: 'Space', desc: 'Align all 3 charts to latest candles' },
      { keys: 'M', desc: 'Maximize / Exit fullscreen on Index chart' },
      { keys: 'S', desc: 'Open SL / Target settings dialog' },
      { keys: 'Esc', desc: 'Close drawer, cancel spot pick, or exit fullscreen' },
      { keys: '?', desc: 'Open Shortcuts & Risk Guard guide' },
    ],
  },
]

export function ScalpingGuideDialog({
  open,
  onOpenChange,
  riskGuard,
  bindings,
  onOpenGamepadConfig,
  compact = false,
}: ScalpingGuideDialogProps) {
  const cap = riskGuard?.opening_capital ?? 0
  const maxLossRs = cap > 0 ? cap * ((riskGuard?.max_daily_loss_pct ?? 20) / 100) : 0
  const streakPct = riskGuard?.max_trade_loss_pct ?? 2
  const maxStreak = riskGuard?.streak_limit ?? 3
  const curStreak = riskGuard?.consecutive_losses ?? 0

  const padEntries = bindings
    ? Object.entries(bindings)
        .map(([k, v]) => [Number(k), v] as const)
        .sort((a, b) => a[0] - b[0])
    : []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="st-panel flex max-h-[88vh] max-w-2xl flex-col overflow-hidden border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm font-bold text-[#DFE2EB]">
            <ShieldAlert className="h-4 w-4 text-[#4EDEA3]" />
            {compact ? 'Risk Guard Rules & Guide' : 'Shortcuts & Risk Guard Rules'}
          </DialogTitle>
          <DialogDescription className="text-xs text-[#86948A]">
            Server-enforced daily risk protection rules
            {compact
              ? ' active on Mobile & Desktop.'
              : ', keyboard hotkeys, and controller bindings.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-3 overflow-y-auto pr-1">
          {/* RISK GUARD RULES */}
          <section className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-[#DFE2EB]">
                <Lock className="h-3.5 w-3.5 text-[#EF4444]" />
                Risk Guard Lines &amp; Daily Rules (Server-Enforced)
              </div>
              {riskGuard && (
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    riskGuard.is_locked
                      ? 'bg-[#410002] text-[#FFB4AB]'
                      : 'bg-[#003824] text-[#4EDEA3]'
                  }`}
                >
                  {riskGuard.is_locked
                    ? 'LOCKED TODAY'
                    : `ACTIVE · Streak ${curStreak}/${maxStreak}`}
                </span>
              )}
            </div>

            {cap > 0 && (
              <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                  <div className="text-[9px] uppercase text-[#86948A]">Day Capital</div>
                  <div className="font-bold text-[#DFE2EB]">
                    ₹{cap.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </div>
                </div>
                <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                  <div className="text-[9px] uppercase text-[#86948A]">
                    Loss threshold ({streakPct}%)
                  </div>
                  <div className="font-bold text-[#FFB95F]">
                    ₹
                    {(cap * (streakPct / 100)).toLocaleString('en-IN', {
                      maximumFractionDigits: 0,
                    })}
                  </div>
                </div>
                <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                  <div className="text-[9px] uppercase text-[#EF4444]">
                    Max Day Loss (−{riskGuard?.max_daily_loss_pct ?? 20}%)
                  </div>
                  <div className="font-bold text-[#EF4444]">
                    −₹{maxLossRs.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </div>
                </div>
              </div>
            )}

            <ul className="space-y-1.5 text-xs text-[#BBCABF]">
              <li className="rounded border border-[#2D3137]/60 bg-[#10141A] px-2.5 py-1.5">
                <span className="font-semibold text-[#DFE2EB]">1. Fixed Day Capital:</span> Opening
                capital is snapshotted once per IST day from broker margin and stays locked all day
                so loss thresholds never shrink mid-session.
              </li>
              <li className="rounded border border-[#2D3137]/60 bg-[#10141A] px-2.5 py-1.5">
                <span className="font-semibold text-[#FFB95F]">
                  2. {maxStreak}-Loss Streak Lock (−{streakPct}%):
                </span>{' '}
                Any {maxStreak} consecutive closed round-trip trades losing{' '}
                <span className="font-mono text-[#FFB4AB]">≥ {streakPct}%</span> of capital locks
                new entries today. Only a closed win of{' '}
                <span className="font-mono text-[#4EDEA3]">
                  ≥ +{riskGuard?.reset_win_pct ?? 2}%
                </span>{' '}
                resets the streak.
              </li>
              <li className="rounded border border-[#2D3137]/60 bg-[#10141A] px-2.5 py-1.5">
                <span className="font-semibold text-[#EF4444]">
                  3. Daily Max Loss Kill (−{riskGuard?.max_daily_loss_pct ?? 20}%):
                </span>{' '}
                If live daily P&amp;L (Realized + Unrealized) drops to{' '}
                <span className="font-mono text-[#EF4444]">
                  −{riskGuard?.max_daily_loss_pct ?? 20}%
                </span>
                , the server locks entries and attempts to close open scalper positions. Verify
                fills and remaining protection with the broker.
              </li>
              <li className="rounded border border-[#2D3137]/60 bg-[#10141A] px-2.5 py-1.5">
                <span className="font-semibold text-[#4EDEA3]">4. Closing positions</span> Use the
                leg or scalper exit controls to reduce positions during a lock. Disarming manual
                orders leaves automatic entries active. Check the Auto list before leaving the
                terminal.
              </li>
            </ul>
          </section>

          {/* KEYBOARD SHORTCUTS */}
          {!compact && (
            <section className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-3">
              <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-[#DFE2EB]">
                <Keyboard className="h-3.5 w-3.5 text-[#4EDEA3]" />
                Keyboard Shortcuts
              </div>
              <p className="text-xs">
                Arrow keys send orders when manual trading is armed. A sell order can open a short
                position. Close dialogs and leave text fields before using shortcuts.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {KEYBOARD_GROUPS.map((grp) => (
                  <div
                    key={grp.title}
                    className={`space-y-1 rounded border border-[#2D3137]/70 bg-[#10141A] p-2 ${
                      grp.title === 'Charts & Controls' ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <div className="font-mono text-[10px] font-bold uppercase text-[#86948A]">
                      {grp.title}
                    </div>
                    {grp.items.map((item) => (
                      <div
                        key={item.keys}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-[#BBCABF]">{item.desc}</span>
                        <kbd className="shrink-0 rounded border border-[#2D3137] bg-[#181C22] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4EDEA3]">
                          {item.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* GAMEPAD SHORTCUTS */}
          {!compact && padEntries.length > 0 && (
            <section className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-[#DFE2EB]">
                  <Gamepad2 className="h-3.5 w-3.5 text-[#4EDEA3]" />
                  Controller / Gamepad Bindings
                </div>
                {onOpenGamepadConfig && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onOpenChange(false)
                      onOpenGamepadConfig()
                    }}
                    className="h-6 border-[#2D3137] bg-[#10141A] px-2 text-[10px] text-[#DFE2EB] hover:bg-[#262A31]"
                  >
                    Customize Pad
                  </Button>
                )}
              </div>
              <div className="grid gap-1 sm:grid-cols-2">
                {padEntries.map(([btnIdx, actionId]) => (
                  <div
                    key={btnIdx}
                    className="flex items-center justify-between gap-2 rounded border border-[#2D3137]/70 bg-[#10141A] px-2 py-1 text-[11px]"
                  >
                    <span className="truncate text-[#BBCABF]">
                      {getGamepadActionMeta(actionId).label}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-[#4EDEA3]">
                      {formatGamepadButton(btnIdx)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
