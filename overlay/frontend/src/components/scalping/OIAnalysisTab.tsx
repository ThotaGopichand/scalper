import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { useState } from 'react'
import {
  analyzeOIPlaybook,
  formatOI,
  type FailureRuleSeverity,
  type SetupBias,
} from '@/lib/oiAnalysis'
import type { OIProfileResponse } from '@/types/scalping'

interface OIAnalysisTabProps {
  oiProfile: OIProfileResponse | null
  spotLtp?: number | null
  optionsMode?: boolean
  loading?: boolean
  onRefresh?: () => void
}

function RuleIcon({ severity }: { severity: FailureRuleSeverity }) {
  if (severity === 'danger') {
    return <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
  }
  if (severity === 'warn') {
    return <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FFB95F]" />
  }
  return <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4EDEA3]" />
}

export function OIAnalysisTab({
  oiProfile,
  spotLtp,
  optionsMode = true,
  loading = false,
  onRefresh,
}: OIAnalysisTabProps) {
  const [setupOverride, setSetupOverride] = useState<SetupBias | null>(null)

  if (!optionsMode) {
    return (
      <div className="py-10 text-center text-xs text-[#86948A]">
        OI analysis is available in <span className="font-semibold text-[#DFE2EB]">OPTIONS</span>{' '}
        mode (NFO / BFO).
      </div>
    )
  }

  if (loading && !oiProfile) {
    return (
      <div className="py-10 text-center font-mono text-xs text-[#86948A]">
        Loading live OI profile...
      </div>
    )
  }

  if (!oiProfile || !oiProfile.strikes || oiProfile.strikes.length === 0) {
    return (
      <div className="space-y-2 py-10 text-center text-xs text-[#86948A]">
        <div>No OI data available yet for this expiry.</div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1 rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-1 font-mono text-[11px] text-[#DFE2EB] hover:bg-[#262A31]"
          >
            <RefreshCw className="h-3 w-3" />
            Fetch OI
          </button>
        )}
      </div>
    )
  }

  const analysis = analyzeOIPlaybook(oiProfile, spotLtp, setupOverride)
  const {
    spot,
    r1,
    r2,
    s1,
    s2,
    pcr,
    pcrBias,
    wallSpan,
    distToR1,
    distToS1,
    spotPositionPct,
    zoneLabel,
    recommendedSetup,
    activeSetup,
    expectedMove,
    safeMove,
    invalidationPrice,
    failureRules,
    ladderRows,
  } = analysis

  const dangerCount = failureRules.filter((r) => r.severity === 'danger').length
  const warnCount = failureRules.filter((r) => r.severity === 'warn').length

  return (
    <div className="space-y-2.5">
      {/* Header strip */}
      <div className="flex items-center justify-between font-mono text-[10px] text-[#86948A]">
        <span>
          <span className="font-semibold text-[#DFE2EB]">{oiProfile.underlying}</span>
          {oiProfile.expiry_date ? ` · ${oiProfile.expiry_date}` : ''}
        </span>
        <div className="flex items-center gap-1.5">
          {oiProfile.updated_at && <span>OI {oiProfile.updated_at} (15s)</span>}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              title="Refresh OI snapshot"
              aria-label="Refresh OI snapshot"
              className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* 4 Key Metrics */}
      <div className="grid grid-cols-4 gap-1.5">
        <div className="rounded border border-[#2D3137] bg-[#10141A] px-2 py-1.5">
          <div className="font-mono text-[9px] uppercase text-[#86948A]">Spot</div>
          <div className="font-mono text-xs font-bold tabular-nums text-[#DFE2EB]">
            {spot > 0 ? spot.toFixed(1) : '—'}
          </div>
        </div>
        <div className="rounded border border-[#2D3137] bg-[#10141A] px-2 py-1.5">
          <div className="font-mono text-[9px] uppercase text-[#86948A]">PCR</div>
          <div
            className={`font-mono text-xs font-bold tabular-nums ${
              pcrBias === 'bullish'
                ? 'text-[#4EDEA3]'
                : pcrBias === 'bearish'
                  ? 'text-[#EF4444]'
                  : 'text-[#DFE2EB]'
            }`}
          >
            {pcr != null ? pcr.toFixed(2) : '—'}
          </div>
        </div>
        <div className="rounded border border-[#2D3137] bg-[#10141A] px-2 py-1.5">
          <div className="font-mono text-[9px] uppercase text-[#4EDEA3]/80">Sup S1</div>
          <div className="font-mono text-xs font-bold tabular-nums text-[#4EDEA3]">
            {s1 ?? '—'}
          </div>
        </div>
        <div className="rounded border border-[#2D3137] bg-[#10141A] px-2 py-1.5">
          <div className="font-mono text-[9px] uppercase text-[#EF4444]/80">Res R1</div>
          <div className="font-mono text-xs font-bold tabular-nums text-[#EF4444]">
            {r1 ?? '—'}
          </div>
        </div>
      </div>

      {/* Support <-> Spot <-> Resistance Range Gauge */}
      <div className="space-y-1.5 rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
              zoneLabel.includes('RESISTANCE')
                ? 'bg-[#410002]/80 text-[#FFB4AB]'
                : zoneLabel.includes('SUPPORT')
                  ? 'bg-[#003824]/80 text-[#4EDEA3]'
                  : zoneLabel.includes('BREAK')
                    ? 'bg-[#2A1700] text-[#FFB95F]'
                    : 'bg-[#262A31] text-[#DFE2EB]'
            }`}
          >
            {zoneLabel}
          </span>
          <span className="font-mono text-[10px] text-[#86948A] tabular-nums">
            {wallSpan != null ? `Span ${wallSpan} pts` : ''}
          </span>
        </div>

        <div className="relative flex h-2.5 items-center rounded-full bg-[#10141A] px-1">
          <div className="h-1 w-full rounded-full bg-gradient-to-r from-[#10B981]/50 via-[#475569]/40 to-[#EF4444]/50" />
          <span
            className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#10141A] bg-[#38BDF8] shadow"
            style={{ left: `${spotPositionPct}%` }}
            title={spot > 0 ? `Spot ${spot.toFixed(1)}` : undefined}
          />
        </div>

        <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
          <span className="text-[#4EDEA3]">
            S1 {s1 ?? '—'}
            {distToS1 != null
              ? ` (${distToS1 >= 0 ? '+' : ''}${Math.round(distToS1)} pts)`
              : ''}
          </span>
          <span className="text-[#EF4444]">
            {distToR1 != null
              ? `${distToR1 >= 0 ? '+' : ''}${Math.round(distToR1)} pts to `
              : ''}
            R1 {r1 ?? '—'}
          </span>
        </div>
      </div>

      {/* Playbook: Expected Move, Safe Move & What Makes It Fail */}
      <div className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5">
        <div className="grid grid-cols-2 gap-1 rounded bg-[#10141A] p-1">
          <button
            type="button"
            onClick={() => setSetupOverride('PE_AT_RES')}
            className={`rounded px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
              activeSetup === 'PE_AT_RES'
                ? 'bg-[#410002] text-[#FFB4AB]'
                : 'text-[#86948A] hover:text-[#DFE2EB]'
            }`}
          >
            PE at Res (R1){recommendedSetup === 'PE_AT_RES' ? ' ★' : ''}
          </button>
          <button
            type="button"
            onClick={() => setSetupOverride('CE_AT_SUP')}
            className={`rounded px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
              activeSetup === 'CE_AT_SUP'
                ? 'bg-[#003824] text-[#4EDEA3]'
                : 'text-[#86948A] hover:text-[#DFE2EB]'
            }`}
          >
            CE at Sup (S1){recommendedSetup === 'CE_AT_SUP' ? ' ★' : ''}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded border border-[#2D3137]/80 bg-[#10141A] p-2">
            <div className="font-mono text-[9px] uppercase text-[#86948A]">
              Expected Move (Straddle)
            </div>
            <div className="font-mono text-xs font-bold tabular-nums text-[#DFE2EB]">
              {expectedMove.oneSigma != null ? `±${expectedMove.oneSigma} pts` : '—'}
            </div>
            <div className="font-mono text-[10px] tabular-nums text-[#86948A]">
              {expectedMove.straddle != null
                ? `ATM ₹${expectedMove.straddle.toFixed(0)} · ${expectedMove.lowerBound?.toFixed(0)}–${expectedMove.upperBound?.toFixed(0)}`
                : 'ATM quotes unavailable'}
            </div>
          </div>

          <div className="rounded border border-[#2D3137]/80 bg-[#10141A] p-2">
            <div className="font-mono text-[9px] uppercase text-[#4EDEA3]/80">
              Safe Move (Tight Scalp)
            </div>
            <div className="font-mono text-xs font-bold tabular-nums text-[#4EDEA3]">
              {safeMove ? `+${safeMove.pointsLow}–${safeMove.pointsHigh} pts` : 'Wait / Reclaim'}
            </div>
            <div className="font-mono text-[10px] tabular-nums text-[#86948A]">
              {safeMove
                ? `${safeMove.targetNear.toFixed(0)} → ${safeMove.targetFar.toFixed(0)}`
                : activeSetup === 'PE_AT_RES'
                  ? 'Spot below/near S1'
                  : 'Spot above/near R1'}
            </div>
          </div>
        </div>

        {invalidationPrice != null && (
          <div className="flex items-center justify-between rounded border border-[#EF4444]/35 bg-[#410002]/40 px-2 py-1 font-mono text-[10px]">
            <span className="inline-flex items-center gap-1 font-semibold text-[#FFB4AB]">
              <ShieldAlert className="h-3.5 w-3.5 text-[#EF4444]" />
              FAILS IF SPOT {activeSetup === 'PE_AT_RES' ? 'HOLDS >' : 'HOLDS <'}{' '}
              {invalidationPrice}
            </span>
            <span className="text-[#86948A]">
              Next {activeSetup === 'PE_AT_RES' ? `R2 ${r2 ?? '—'}` : `S2 ${s2 ?? '—'}`}
            </span>
          </div>
        )}

        {/* What Makes It Fail Checklist */}
        <div className="space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px] font-semibold uppercase text-[#86948A]">
            <span>What Makes It Fail</span>
            <span
              className={
                dangerCount > 0
                  ? 'text-[#EF4444]'
                  : warnCount > 0
                    ? 'text-[#FFB95F]'
                    : 'text-[#4EDEA3]'
              }
            >
              {dangerCount > 0
                ? `${dangerCount} Fail Risk`
                : warnCount > 0
                  ? `${warnCount} Caution`
                  : 'Setup Clean'}
            </span>
          </div>
          {failureRules.map((rule) => (
            <div
              key={rule.id}
              className={`flex items-start gap-1.5 rounded border px-2 py-1.5 ${
                rule.severity === 'danger'
                  ? 'border-[#EF4444]/40 bg-[#410002]/25'
                  : rule.severity === 'warn'
                    ? 'border-[#FFB95F]/30 bg-[#2A1700]/40'
                    : 'border-[#2D3137]/70 bg-[#10141A]'
              }`}
            >
              <RuleIcon severity={rule.severity} />
              <div className="min-w-0">
                <div className="font-mono text-[10px] font-semibold text-[#DFE2EB]">
                  {rule.label}
                </div>
                <div className="text-[10px] leading-snug text-[#86948A]">{rule.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Butterfly OI Strike Ladder */}
      <div className="rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5">
        <div className="mb-1.5 grid grid-cols-[1fr_76px_1fr] items-center font-mono text-[9px] font-semibold uppercase text-[#86948A]">
          <span className="text-right pr-2 text-[#4EDEA3]/80">Put OI (Sup)</span>
          <span className="text-center">Strike</span>
          <span className="pl-2 text-[#EF4444]/80">Call OI (Res)</span>
        </div>

        <div className="space-y-1">
          {ladderRows.map((row) => (
            <div
              key={row.strike}
              className={`grid grid-cols-[1fr_76px_1fr] items-center rounded px-1 py-0.5 font-mono text-[10px] ${
                row.isAtm
                  ? 'border border-[#38BDF8]/40 bg-[#10141A]'
                  : 'hover:bg-[#10141A]/60'
              }`}
            >
              {/* Left: Put OI bar growing left from center */}
              <div className="flex items-center justify-end gap-1 pr-1.5">
                {row.isS1 && (
                  <span className="rounded bg-[#003824] px-1 text-[9px] font-bold text-[#4EDEA3]">
                    S1
                  </span>
                )}
                {row.isS2 && (
                  <span className="rounded bg-[#003824]/60 px-1 text-[9px] text-[#4EDEA3]/80">
                    S2
                  </span>
                )}
                <span className="text-[9px] tabular-nums text-[#86948A]">
                  {formatOI(row.put_oi)}
                </span>
                <div className="flex h-2.5 w-16 justify-end overflow-hidden rounded-l bg-[#10141A]">
                  <div
                    className="h-full rounded-l bg-[#10B981]/80"
                    style={{ width: `${row.putPct}%` }}
                  />
                </div>
              </div>

              {/* Center: Strike */}
              <div
                className={`text-center font-bold tabular-nums ${
                  row.isAtm ? 'text-[#38BDF8]' : 'text-[#DFE2EB]'
                }`}
              >
                {row.strike}
              </div>

              {/* Right: Call OI bar growing right from center */}
              <div className="flex items-center justify-start gap-1 pl-1.5">
                <div className="flex h-2.5 w-16 justify-start overflow-hidden rounded-r bg-[#10141A]">
                  <div
                    className="h-full rounded-r bg-[#EF4444]/80"
                    style={{ width: `${row.callPct}%` }}
                  />
                </div>
                <span className="text-[9px] tabular-nums text-[#86948A]">
                  {formatOI(row.call_oi)}
                </span>
                {row.isR1 && (
                  <span className="rounded bg-[#410002] px-1 text-[9px] font-bold text-[#FFB4AB]">
                    R1
                  </span>
                )}
                {row.isR2 && (
                  <span className="rounded bg-[#410002]/60 px-1 text-[9px] text-[#FFB4AB]/80">
                    R2
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
