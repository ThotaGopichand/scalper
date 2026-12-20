import { AlertOctagon, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import {
  analyzeOIPlaybook,
  formatOI,
  type FailureRuleItem,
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

function clampPct(val: number): number {
  return Math.max(2, Math.min(98, val))
}

function toBarPct(price: number, minPrice: number, maxPrice: number): number {
  if (!(maxPrice > minPrice)) return 50
  return clampPct(((price - minPrice) / (maxPrice - minPrice)) * 100)
}

function chipClasses(severity: FailureRuleSeverity): string {
  if (severity === 'danger') {
    return 'border-[#EF4444]/60 bg-[#410002]/60 text-[#FFB4AB]'
  }
  if (severity === 'warn') {
    return 'border-[#FFB95F]/50 bg-[#2A1700]/70 text-[#FFB95F]'
  }
  return 'border-[#10B981]/30 bg-[#003824]/35 text-[#4EDEA3]'
}

function ChipDot({ severity }: { severity: FailureRuleSeverity }) {
  if (severity === 'danger') {
    return <AlertOctagon className="h-3 w-3 shrink-0 text-[#EF4444]" />
  }
  if (severity === 'warn') {
    return <AlertTriangle className="h-3 w-3 shrink-0 text-[#FFB95F]" />
  }
  return <CheckCircle2 className="h-3 w-3 shrink-0 text-[#4EDEA3]" />
}

function compactRuleLabel(rule: FailureRuleItem): string {
  if (rule.id === 'breakout') {
    return rule.label.replace('Squeeze Cutoff: ', 'Fail ').replace('Flush Cutoff: ', 'Fail ')
  }
  if (rule.id === 'wall_ratio') {
    const m = rule.label.match(/\(([^)]+)\)/)
    if (rule.severity === 'danger') return `Weak Wall ${m ? m[1] : ''}`.trim()
    if (rule.severity === 'warn') return `Fair Wall ${m ? m[1] : ''}`.trim()
    return `Strong Wall ${m ? m[1] : ''}`.trim()
  }
  if (rule.id === 'pcr') {
    const m = rule.label.match(/\(([^)]+)\)/)
    return `PCR ${m ? m[1] : ''}`.trim()
  }
  if (rule.id === 'span') {
    const m = rule.label.match(/\(([^)]+)\)/)
    if (rule.severity === 'danger') return m ? `Pin ${m[1]}` : 'Pin / Chop'
    return m ? `Range ${m[1]}` : 'Range OK'
  }
  return rule.label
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
        OI view is available in <span className="font-semibold text-[#DFE2EB]">OPTIONS</span> mode.
      </div>
    )
  }

  if (loading && !oiProfile) {
    return (
      <div className="py-10 text-center font-mono text-xs text-[#86948A]">Loading OI...</div>
    )
  }

  if (!oiProfile || !oiProfile.strikes || oiProfile.strikes.length === 0) {
    return (
      <div className="space-y-2 py-10 text-center text-xs text-[#86948A]">
        <div>No OI data yet.</div>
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
    strikeStep,
    r1,
    s1,
    pcr,
    pcrBias,
    distToR1,
    distToS1,
    zoneLabel,
    recommendedSetup,
    activeSetup,
    expectedMove,
    safeMove,
    invalidationPrice,
    failureRules,
    ladderRows,
  } = analysis

  // Keep ladder focused on 9 strikes around ATM so bars are clean and easy to scan
  const atmIdx = ladderRows.findIndex((r) => r.isAtm)
  const compactLadder =
    ladderRows.length <= 9
      ? ladderRows
      : atmIdx >= 0
        ? ladderRows.slice(
            Math.max(0, Math.min(ladderRows.length - 9, atmIdx - 4)),
            Math.max(0, Math.min(ladderRows.length - 9, atmIdx - 4)) + 9
          )
        : ladderRows.slice(0, 9)

  // Visual horizontal map bounds: include S1, R1, Spot, and Invalidation cutoff
  const mapPrices = [s1, r1, spot > 0 ? spot : null, invalidationPrice].filter(
    (v): v is number => v != null && v > 0
  )
  const rawMin = mapPrices.length ? Math.min(...mapPrices) : 0
  const rawMax = mapPrices.length ? Math.max(...mapPrices) : 100
  const pad = Math.max(strikeStep * 0.4, (rawMax - rawMin) * 0.12)
  const barMin = rawMin - pad
  const barMax = rawMax + pad

  const s1Pct = s1 != null ? toBarPct(s1, barMin, barMax) : null
  const r1Pct = r1 != null ? toBarPct(r1, barMin, barMax) : null
  const spotPct = spot > 0 ? toBarPct(spot, barMin, barMax) : null
  const failPct = invalidationPrice != null ? toBarPct(invalidationPrice, barMin, barMax) : null
  const safeBand =
    spot > 0 && safeMove
      ? {
          left: toBarPct(Math.min(spot, safeMove.targetFar), barMin, barMax),
          right: toBarPct(Math.max(spot, safeMove.targetFar), barMin, barMax),
        }
      : null

  const activeAlerts = failureRules.filter((r) => r.severity !== 'ok').slice(0, 2)
  const chipRules = failureRules.filter(
    (r) => r.id !== 'location' && (r.id !== 'breakout' || r.severity !== 'ok')
  )

  return (
    <div className="space-y-2.5">
      {/* Minimal Header */}
      <div className="flex items-center justify-between font-mono text-[10px] text-[#86948A]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#DFE2EB]">{oiProfile.underlying}</span>
          {oiProfile.expiry_date && <span>{oiProfile.expiry_date}</span>}
          {pcr != null && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                pcrBias === 'bullish'
                  ? 'bg-[#003824]/70 text-[#4EDEA3]'
                  : pcrBias === 'bearish'
                    ? 'bg-[#410002]/70 text-[#FFB4AB]'
                    : 'bg-[#262A31] text-[#DFE2EB]'
              }`}
            >
              PCR {pcr.toFixed(2)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {oiProfile.updated_at && <span>{oiProfile.updated_at}</span>}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              title="Refresh OI"
              aria-label="Refresh OI snapshot"
              className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* 1. Visual Battle Map: Sup <-> Safe Target <-> Spot <-> Res + Fail Cutoff */}
      <div className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5">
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
          <span className="font-mono text-[11px] font-bold tabular-nums text-[#DFE2EB]">
            Spot {spot > 0 ? spot.toFixed(1) : '—'}
          </span>
        </div>

        {/* Visual Track */}
        <div className="relative h-6 select-none">
          {/* Base track */}
          <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-[#10141A]" />

          {/* Safe scalp shaded zone */}
          {safeBand && (
            <div
              className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-[#10B981]/50"
              style={{
                left: `${safeBand.left}%`,
                width: `${Math.max(3, safeBand.right - safeBand.left)}%`,
              }}
              title="Safe move zone"
            />
          )}

          {/* S1 Support wall tick */}
          {s1Pct != null && (
            <div
              className="absolute top-0.5 bottom-0.5 w-1 -translate-x-1/2 rounded-full bg-[#10B981]"
              style={{ left: `${s1Pct}%` }}
              title={`Support S1: ${s1}`}
            />
          )}

          {/* R1 Resistance wall tick */}
          {r1Pct != null && (
            <div
              className="absolute top-0.5 bottom-0.5 w-1 -translate-x-1/2 rounded-full bg-[#EF4444]"
              style={{ left: `${r1Pct}%` }}
              title={`Resistance R1: ${r1}`}
            />
          )}

          {/* Invalidation / Fail cutoff dashed line */}
          {failPct != null && (
            <div
              className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 border-l border-dashed border-[#FFB95F]"
              style={{ left: `${failPct}%` }}
              title={`Fails at ${invalidationPrice}`}
            />
          )}

          {/* Live Spot dot */}
          {spotPct != null && (
            <div
              className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#10141A] bg-[#38BDF8] shadow"
              style={{ left: `${spotPct}%` }}
              title={`Spot ${spot.toFixed(1)}`}
            />
          )}
        </div>

        {/* Clean 3-point labels */}
        <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
          <span className="font-semibold text-[#4EDEA3]">
            S1 {s1 ?? '—'}
            {distToS1 != null ? ` (${distToS1 >= 0 ? '+' : ''}${Math.round(distToS1)})` : ''}
          </span>
          <span className="text-[9px] text-[#86948A]">
            {safeMove ? `Safe ${safeMove.targetFar.toFixed(0)}` : ''}
          </span>
          <span className="font-semibold text-[#EF4444]">
            {distToR1 != null ? `(${distToR1 >= 0 ? '+' : ''}${Math.round(distToR1)}) ` : ''}
            R1 {r1 ?? '—'}
          </span>
        </div>
      </div>

      {/* 2. Simple Setup Card: Safe Move, Expected Move & Fail Cutoff */}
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
            PE at Res{recommendedSetup === 'PE_AT_RES' ? ' ★' : ''}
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
            CE at Sup{recommendedSetup === 'CE_AT_SUP' ? ' ★' : ''}
          </button>
        </div>

        {/* 3 Visual KPI Tiles */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="rounded border border-[#10B981]/30 bg-[#10141A] p-2 text-center">
            <div className="font-mono text-[9px] uppercase text-[#4EDEA3]/80">Safe Move</div>
            <div className="font-mono text-xs font-bold tabular-nums text-[#4EDEA3]">
              {safeMove ? `+${safeMove.pointsLow}–${safeMove.pointsHigh}` : 'Wait'}
            </div>
            <div className="font-mono text-[9px] tabular-nums text-[#86948A]">
              {safeMove ? `→ ${safeMove.targetFar.toFixed(0)}` : 'No room'}
            </div>
          </div>

          <div className="rounded border border-[#2D3137] bg-[#10141A] p-2 text-center">
            <div className="font-mono text-[9px] uppercase text-[#86948A]">Expected</div>
            <div className="font-mono text-xs font-bold tabular-nums text-[#DFE2EB]">
              {expectedMove.oneSigma != null ? `±${expectedMove.oneSigma}` : '—'}
            </div>
            <div className="font-mono text-[9px] tabular-nums text-[#86948A]">
              {expectedMove.straddle != null ? `ATM ₹${expectedMove.straddle.toFixed(0)}` : 'pts'}
            </div>
          </div>

          <div className="rounded border border-[#EF4444]/35 bg-[#410002]/30 p-2 text-center">
            <div className="font-mono text-[9px] uppercase text-[#FFB4AB]">Fails If</div>
            <div className="font-mono text-xs font-bold tabular-nums text-[#FFB4AB]">
              {invalidationPrice != null
                ? `${activeSetup === 'PE_AT_RES' ? '>' : '<'} ${invalidationPrice}`
                : '—'}
            </div>
            <div className="font-mono text-[9px] text-[#86948A]">
              {activeSetup === 'PE_AT_RES' ? 'Squeeze' : 'Flush'}
            </div>
          </div>
        </div>

        {/* Visual Failure Status Chips */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {chipRules.map((rule) => (
              <span
                key={rule.id}
                title={rule.detail}
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${chipClasses(rule.severity)}`}
              >
                <ChipDot severity={rule.severity} />
                {compactRuleLabel(rule)}
              </span>
            ))}
          </div>

          {activeAlerts.length > 0 && (
            <div className="space-y-1">
              {activeAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`rounded px-2 py-1 text-[10px] leading-snug ${
                    alert.severity === 'danger'
                      ? 'bg-[#410002]/50 text-[#FFB4AB]'
                      : 'bg-[#2A1700]/60 text-[#FFB95F]'
                  }`}
                >
                  {alert.detail}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Visual Butterfly OI Map (Top 9 Strikes) */}
      <div className="rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5">
        <div className="mb-1.5 grid grid-cols-[1fr_64px_1fr] items-center font-mono text-[9px] font-semibold uppercase text-[#86948A]">
          <span className="pr-2 text-right text-[#4EDEA3]/80">Put (Sup)</span>
          <span className="text-center">Strike</span>
          <span className="pl-2 text-[#EF4444]/80">Call (Res)</span>
        </div>

        <div className="space-y-1">
          {compactLadder.map((row) => (
            <div
              key={row.strike}
              className={`grid grid-cols-[1fr_64px_1fr] items-center rounded px-1 py-0.5 font-mono text-[10px] ${
                row.isAtm
                  ? 'border border-[#38BDF8]/45 bg-[#10141A]'
                  : 'hover:bg-[#10141A]/50'
              }`}
            >
              {/* Left: Put OI Bar */}
              <div className="flex items-center justify-end gap-1.5 pr-1.5">
                {row.isS1 && (
                  <span className="rounded bg-[#003824] px-1 text-[9px] font-bold text-[#4EDEA3]">
                    S1
                  </span>
                )}
                <div className="relative flex h-3.5 w-24 items-center justify-end overflow-hidden rounded-l bg-[#10141A]">
                  <div
                    className={`h-full rounded-l ${
                      row.isS1 ? 'bg-[#10B981]' : 'bg-[#10B981]/60'
                    }`}
                    style={{ width: `${row.putPct}%` }}
                  />
                  {(row.isS1 || row.isAtm) && row.put_oi > 0 && (
                    <span className="pointer-events-none absolute left-1 text-[9px] font-semibold text-[#DFE2EB]/90">
                      {formatOI(row.put_oi)}
                    </span>
                  )}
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

              {/* Right: Call OI Bar */}
              <div className="flex items-center justify-start gap-1.5 pl-1.5">
                <div className="relative flex h-3.5 w-24 items-center justify-start overflow-hidden rounded-r bg-[#10141A]">
                  <div
                    className={`h-full rounded-r ${
                      row.isR1 ? 'bg-[#EF4444]' : 'bg-[#EF4444]/60'
                    }`}
                    style={{ width: `${row.callPct}%` }}
                  />
                  {(row.isR1 || row.isAtm) && row.call_oi > 0 && (
                    <span className="pointer-events-none absolute right-1 text-[9px] font-semibold text-[#DFE2EB]/90">
                      {formatOI(row.call_oi)}
                    </span>
                  )}
                </div>
                {row.isR1 && (
                  <span className="rounded bg-[#410002] px-1 text-[9px] font-bold text-[#FFB4AB]">
                    R1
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
