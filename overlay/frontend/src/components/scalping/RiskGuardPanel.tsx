/**
 * RiskGuardPanel — read-only lock banner shown only when daily risk lock triggers.
 * Enforced on the server; no frontend toggle can unlock or relax limits.
 */
import { Lock } from 'lucide-react'
import type { ScalpingRiskGuardState } from '@/types/scalping'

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
