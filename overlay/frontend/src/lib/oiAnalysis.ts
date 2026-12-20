import type { OIProfileResponse, OIStrikeBar } from '@/types/scalping'

export type SetupBias = 'PE_AT_RES' | 'CE_AT_SUP'
export type FailureRuleSeverity = 'ok' | 'warn' | 'danger'

export interface FailureRuleItem {
  id: string
  label: string
  detail: string
  severity: FailureRuleSeverity
}

export interface SafeMovePlan {
  pointsLow: number
  pointsHigh: number
  targetNear: number
  targetFar: number
  roomPoints: number
  tightRoom: boolean
  summary: string
}

export interface ExpectedMoveSummary {
  straddle: number | null
  oneSigma: number | null
  upperBound: number | null
  lowerBound: number | null
}

export interface OILadderRow extends OIStrikeBar {
  isAtm: boolean
  isR1: boolean
  isR2: boolean
  isS1: boolean
  isS2: boolean
  callPct: number
  putPct: number
}

export interface OIAnalysisResult {
  spot: number
  atmStrike: number | null
  strikeStep: number
  r1: number | null
  r2: number | null
  s1: number | null
  s2: number | null
  totalCallOI: number
  totalPutOI: number
  pcr: number | null
  pcrBias: 'bearish' | 'neutral' | 'bullish'
  wallSpan: number | null
  distToR1: number | null
  distToS1: number | null
  spotPositionPct: number
  zoneLabel: string
  recommendedSetup: SetupBias
  activeSetup: SetupBias
  expectedMove: ExpectedMoveSummary
  safeMove: SafeMovePlan | null
  invalidationPrice: number | null
  failureRules: FailureRuleItem[]
  ladderRows: OILadderRow[]
}

export function formatOI(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 10_000_000) return `${(value / 10_000_000).toFixed(2)}Cr`
  if (value >= 100_000) return `${(value / 100_000).toFixed(1)}L`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return Math.round(value).toString()
}

function inferStrikeStep(strikes: OIStrikeBar[]): number {
  if (strikes.length < 2) return 50
  const sorted = [...strikes].sort((a, b) => a.strike - b.strike)
  const diffs: number[] = []
  for (let i = 0; i < sorted.length - 1; i++) {
    const d = sorted[i + 1].strike - sorted[i].strike
    if (d > 0) diffs.push(d)
  }
  if (diffs.length === 0) return 50
  diffs.sort((a, b) => a - b)
  return diffs[Math.floor(diffs.length / 2)] || 50
}

function inferWalls(strikes: OIStrikeBar[]) {
  const byCall = [...strikes].filter((r) => r.call_oi > 0).sort((a, b) => b.call_oi - a.call_oi)
  const byPut = [...strikes].filter((r) => r.put_oi > 0).sort((a, b) => b.put_oi - a.put_oi)
  return {
    r1: byCall[0]?.strike ?? null,
    r2: byCall[1]?.strike ?? null,
    s1: byPut[0]?.strike ?? null,
    s2: byPut[1]?.strike ?? null,
  }
}

export function analyzeOIPlaybook(
  profile: OIProfileResponse,
  liveSpotLtp?: number | null,
  setupOverride?: SetupBias | null
): OIAnalysisResult {
  const sortedAsc = [...(profile.strikes || [])].sort((a, b) => a.strike - b.strike)
  const strikeStep =
    profile.strike_step && profile.strike_step > 0
      ? profile.strike_step
      : inferStrikeStep(sortedAsc)

  const spot =
    liveSpotLtp && liveSpotLtp > 0
      ? liveSpotLtp
      : profile.underlying_ltp && profile.underlying_ltp > 0
        ? profile.underlying_ltp
        : profile.atm_strike && profile.atm_strike > 0
          ? profile.atm_strike
          : 0

  let atmStrike: number | null =
    profile.atm_strike && profile.atm_strike > 0 ? profile.atm_strike : null
  if (spot > 0 && sortedAsc.length > 0) {
    let best = sortedAsc[0]
    let bestDiff = Math.abs(sortedAsc[0].strike - spot)
    for (const row of sortedAsc) {
      const diff = Math.abs(row.strike - spot)
      if (diff < bestDiff) {
        best = row
        bestDiff = diff
      }
    }
    atmStrike = best.strike
  }

  const inferred = inferWalls(sortedAsc)
  const r1 = profile.resistance_strike ?? inferred.r1
  const r2 = profile.resistance_2_strike ?? inferred.r2
  const s1 = profile.support_strike ?? inferred.s1
  const s2 = profile.support_2_strike ?? inferred.s2

  const totalCallOI =
    typeof profile.total_call_oi === 'number'
      ? profile.total_call_oi
      : sortedAsc.reduce((acc, r) => acc + Math.max(0, r.call_oi), 0)
  const totalPutOI =
    typeof profile.total_put_oi === 'number'
      ? profile.total_put_oi
      : sortedAsc.reduce((acc, r) => acc + Math.max(0, r.put_oi), 0)

  const pcr =
    typeof profile.pcr === 'number'
      ? profile.pcr
      : totalCallOI > 0
        ? Number((totalPutOI / totalCallOI).toFixed(2))
        : null

  const pcrBias: OIAnalysisResult['pcrBias'] =
    pcr == null ? 'neutral' : pcr < 0.75 ? 'bearish' : pcr > 1.25 ? 'bullish' : 'neutral'

  const wallSpan = r1 != null && s1 != null ? r1 - s1 : null
  const distToR1 = r1 != null && spot > 0 ? r1 - spot : null
  const distToS1 = s1 != null && spot > 0 ? spot - s1 : null

  let spotPositionPct = 50
  if (r1 != null && s1 != null && r1 > s1 && spot > 0) {
    spotPositionPct = Math.max(0, Math.min(100, ((spot - s1) / (r1 - s1)) * 100))
  }

  const nearThreshold = strikeStep * 0.65
  let zoneLabel = 'MID-RANGE'
  if (distToR1 != null && distToR1 < -strikeStep * 0.35) {
    zoneLabel = 'BREAKOUT ABOVE R1'
  } else if (distToS1 != null && distToS1 < -strikeStep * 0.35) {
    zoneLabel = 'BREAKDOWN BELOW S1'
  } else if (distToR1 != null && distToR1 <= nearThreshold) {
    zoneLabel = 'AT RESISTANCE · PE ZONE'
  } else if (distToS1 != null && distToS1 <= nearThreshold) {
    zoneLabel = 'AT SUPPORT · CE ZONE'
  }

  const recommendedSetup: SetupBias =
    distToR1 != null && distToS1 != null
      ? Math.abs(distToR1) <= Math.abs(distToS1)
        ? 'PE_AT_RES'
        : 'CE_AT_SUP'
      : distToR1 != null
        ? 'PE_AT_RES'
        : 'CE_AT_SUP'
  const activeSetup = setupOverride ?? recommendedSetup

  let straddle: number | null =
    profile.atm_straddle && profile.atm_straddle > 0 ? profile.atm_straddle : null
  if (straddle == null && atmStrike != null) {
    const atmRow = sortedAsc.find((r) => r.strike === atmStrike)
    if (atmRow && (atmRow.call_ltp ?? 0) > 0 && (atmRow.put_ltp ?? 0) > 0) {
      straddle = Number(((atmRow.call_ltp ?? 0) + (atmRow.put_ltp ?? 0)).toFixed(2))
    }
  }
  const expectedMove: ExpectedMoveSummary = {
    straddle,
    oneSigma: straddle != null ? Math.round(straddle * 0.85) : null,
    upperBound: straddle != null && spot > 0 ? Number((spot + straddle).toFixed(1)) : null,
    lowerBound: straddle != null && spot > 0 ? Number((spot - straddle).toFixed(1)) : null,
  }

  // Tighter Safe Move: conservative 35%-50% scalp of available room before opposite wall defense,
  // additionally capped at 55% of ATM Straddle when straddle pricing is available.
  let safeMove: SafeMovePlan | null = null
  if (spot > 0) {
    if (activeSetup === 'PE_AT_RES' && s1 != null && spot > s1) {
      const room = spot - s1
      const cappedRoom = straddle && straddle > 0 ? Math.min(room, straddle * 0.55) : room
      const maxBeforeBuffer = Math.max(5, room - strikeStep * 0.25)
      const lowPts = Math.max(5, Math.min(maxBeforeBuffer, Math.round(cappedRoom * 0.35)))
      const highPts = Math.max(
        lowPts,
        Math.min(maxBeforeBuffer, Math.round(cappedRoom * 0.5))
      )
      safeMove = {
        pointsLow: lowPts,
        pointsHigh: highPts,
        targetNear: Number((spot - lowPts).toFixed(1)),
        targetFar: Number((spot - highPts).toFixed(1)),
        roomPoints: Math.round(room),
        tightRoom: room < strikeStep,
        summary: `Bank +${lowPts}–${highPts} spot pts (${(spot - highPts).toFixed(0)}–${(spot - lowPts).toFixed(0)}) before S1 (${s1}) defense`,
      }
    } else if (activeSetup === 'CE_AT_SUP' && r1 != null && r1 > spot) {
      const room = r1 - spot
      const cappedRoom = straddle && straddle > 0 ? Math.min(room, straddle * 0.55) : room
      const maxBeforeBuffer = Math.max(5, room - strikeStep * 0.25)
      const lowPts = Math.max(5, Math.min(maxBeforeBuffer, Math.round(cappedRoom * 0.35)))
      const highPts = Math.max(
        lowPts,
        Math.min(maxBeforeBuffer, Math.round(cappedRoom * 0.5))
      )
      safeMove = {
        pointsLow: lowPts,
        pointsHigh: highPts,
        targetNear: Number((spot + lowPts).toFixed(1)),
        targetFar: Number((spot + highPts).toFixed(1)),
        roomPoints: Math.round(room),
        tightRoom: room < strikeStep,
        summary: `Bank +${lowPts}–${highPts} spot pts (${(spot + lowPts).toFixed(0)}–${(spot + highPts).toFixed(0)}) before R1 (${r1}) supply`,
      }
    }
  }

  const squeezeBuffer = Number((strikeStep * 0.35).toFixed(1))
  const invalidationPrice =
    activeSetup === 'PE_AT_RES'
      ? r1 != null
        ? Number((r1 + squeezeBuffer).toFixed(1))
        : null
      : s1 != null
        ? Number((s1 - squeezeBuffer).toFixed(1))
        : null

  const failureRules: FailureRuleItem[] = []
  if (activeSetup === 'PE_AT_RES') {
    if (r1 != null && invalidationPrice != null && spot > 0) {
      if (spot >= invalidationPrice) {
        failureRules.push({
          id: 'breakout',
          label: 'Resistance Broken (Squeeze)',
          detail: `Spot (${spot.toFixed(1)}) > ${invalidationPrice} — R1 Call writers trapped; squeeze risk toward ${r2 ?? r1 + strikeStep}.`,
          severity: 'danger',
        })
      } else {
        failureRules.push({
          id: 'breakout',
          label: `Squeeze Cutoff: > ${invalidationPrice}`,
          detail: `Trade fails if Spot holds above ${invalidationPrice} (R1 + ${squeezeBuffer} pts) — exits before Call short-covering.`,
          severity: 'ok',
        })
      }
    }

    const r1Row = r1 != null ? sortedAsc.find((r) => r.strike === r1) : undefined
    if (r1Row && r1Row.call_oi > 0) {
      const ratio = r1Row.put_oi > 0 ? r1Row.call_oi / r1Row.put_oi : 9.9
      if (ratio < 1.2) {
        failureRules.push({
          id: 'wall_ratio',
          label: `Contested R1 Wall (${ratio.toFixed(1)}x)`,
          detail: `Put OI at ${r1} (${formatOI(r1Row.put_oi)}) rivals Call OI (${formatOI(r1Row.call_oi)}) — high breakout risk.`,
          severity: 'danger',
        })
      } else if (ratio < 1.5) {
        failureRules.push({
          id: 'wall_ratio',
          label: `Moderate R1 Wall (${ratio.toFixed(1)}x)`,
          detail: `Call OI leads Put OI by ${ratio.toFixed(1)}x at ${r1} — wait for candle rejection, avoid blind fade.`,
          severity: 'warn',
        })
      } else {
        failureRules.push({
          id: 'wall_ratio',
          label: `Strong R1 Call Wall (${ratio.toFixed(1)}x)`,
          detail: `Call OI (${formatOI(r1Row.call_oi)}) strongly dominates Put OI (${formatOI(r1Row.put_oi)}) at ${r1}.`,
          severity: 'ok',
        })
      }
    }

    if (pcr != null) {
      if (pcr > 1.35) {
        failureRules.push({
          id: 'pcr',
          label: `Bullish PCR Skew (${pcr.toFixed(2)})`,
          detail: 'Overall Put OI heavily outweighs Calls — shorting/buying PE fights broad Put support.',
          severity: 'danger',
        })
      } else if (pcr > 1.15) {
        failureRules.push({
          id: 'pcr',
          label: `Mild Bullish PCR (${pcr.toFixed(2)})`,
          detail: 'Put writers active underneath; keep PE targets tight and respect trailing SL.',
          severity: 'warn',
        })
      } else {
        failureRules.push({
          id: 'pcr',
          label: `PCR Aligned (${pcr.toFixed(2)})`,
          detail: 'Overall Put/Call balance does not oppose resistance rejection.',
          severity: 'ok',
        })
      }
    }

    if (wallSpan != null) {
      if (wallSpan <= 0 || wallSpan <= strikeStep) {
        failureRules.push({
          id: 'span',
          label: wallSpan === 0 ? `Pin / Battle at ${r1}` : `Compressed Range (${wallSpan} pts)`,
          detail:
            wallSpan === 0
              ? `Highest Call & Put OI sit on the same strike (${r1}) — high chop & theta decay risk.`
              : `R1 (${r1}) and S1 (${s1}) are only ${wallSpan} pts apart — tiny scalp corridor.`,
          severity: 'danger',
        })
      } else if (distToS1 != null && distToS1 < strikeStep) {
        failureRules.push({
          id: 'span',
          label: `Tight Room to S1 (${Math.round(distToS1)} pts)`,
          detail: `Spot is already close to S1 (${s1}); poor R:R for fresh PE.`,
          severity: 'warn',
        })
      } else {
        failureRules.push({
          id: 'span',
          label: `Healthy Corridor (${wallSpan} pts)`,
          detail: `Clean ${wallSpan} pts gap between S1 (${s1}) and R1 (${r1}).`,
          severity: 'ok',
        })
      }
    }

    if (distToR1 != null && distToR1 > strikeStep * 0.8) {
      failureRules.push({
        id: 'location',
        label: `Far From R1 (-${Math.round(distToR1)} pts)`,
        detail: `Spot is ${Math.round(distToR1)} pts below R1 (${r1}) — chasing mid-range lowers R:R; wait near ${r1}.`,
        severity: 'warn',
      })
    } else if (distToR1 != null && invalidationPrice != null && spot < invalidationPrice) {
      failureRules.push({
        id: 'location',
        label: 'At Resistance Location',
        detail:
          distToR1 >= 0
            ? `Spot is ${Math.round(distToR1)} pts below R1 (${r1}) — close to invalidation, tight SL possible.`
            : `Spot probing ${Math.abs(Math.round(distToR1))} pts above R1 — only fade on failed breakout wick.`,
        severity: 'ok',
      })
    }
  } else {
    if (s1 != null && invalidationPrice != null && spot > 0) {
      if (spot <= invalidationPrice) {
        failureRules.push({
          id: 'breakout',
          label: 'Support Broken (Flush)',
          detail: `Spot (${spot.toFixed(1)}) < ${invalidationPrice} — S1 Put writers trapped; drop risk toward ${s2 ?? s1 - strikeStep}.`,
          severity: 'danger',
        })
      } else {
        failureRules.push({
          id: 'breakout',
          label: `Flush Cutoff: < ${invalidationPrice}`,
          detail: `Trade fails if Spot holds below ${invalidationPrice} (S1 − ${squeezeBuffer} pts) — exits before Put unwinding.`,
          severity: 'ok',
        })
      }
    }

    const s1Row = s1 != null ? sortedAsc.find((r) => r.strike === s1) : undefined
    if (s1Row && s1Row.put_oi > 0) {
      const ratio = s1Row.call_oi > 0 ? s1Row.put_oi / s1Row.call_oi : 9.9
      if (ratio < 1.2) {
        failureRules.push({
          id: 'wall_ratio',
          label: `Contested S1 Wall (${ratio.toFixed(1)}x)`,
          detail: `Call OI at ${s1} (${formatOI(s1Row.call_oi)}) rivals Put OI (${formatOI(s1Row.put_oi)}) — high breakdown risk.`,
          severity: 'danger',
        })
      } else if (ratio < 1.5) {
        failureRules.push({
          id: 'wall_ratio',
          label: `Moderate S1 Wall (${ratio.toFixed(1)}x)`,
          detail: `Put OI leads Call OI by ${ratio.toFixed(1)}x at ${s1} — confirm bounce before entering CE.`,
          severity: 'warn',
        })
      } else {
        failureRules.push({
          id: 'wall_ratio',
          label: `Strong S1 Put Wall (${ratio.toFixed(1)}x)`,
          detail: `Put OI (${formatOI(s1Row.put_oi)}) strongly dominates Call OI (${formatOI(s1Row.call_oi)}) at ${s1}.`,
          severity: 'ok',
        })
      }
    }

    if (pcr != null) {
      if (pcr < 0.65) {
        failureRules.push({
          id: 'pcr',
          label: `Bearish PCR Skew (${pcr.toFixed(2)})`,
          detail: 'Overall Call OI heavily outweighs Puts — buying CE fights strong overhead Call supply.',
          severity: 'danger',
        })
      } else if (pcr < 0.85) {
        failureRules.push({
          id: 'pcr',
          label: `Mild Bearish PCR (${pcr.toFixed(2)})`,
          detail: 'Call writers active overhead; keep CE bounce targets tight.',
          severity: 'warn',
        })
      } else {
        failureRules.push({
          id: 'pcr',
          label: `PCR Aligned (${pcr.toFixed(2)})`,
          detail: 'Overall Put/Call balance supports defending S1.',
          severity: 'ok',
        })
      }
    }

    if (wallSpan != null) {
      if (wallSpan <= 0 || wallSpan <= strikeStep) {
        failureRules.push({
          id: 'span',
          label: wallSpan === 0 ? `Pin / Battle at ${s1}` : `Compressed Range (${wallSpan} pts)`,
          detail:
            wallSpan === 0
              ? `Highest Call & Put OI sit on the same strike (${s1}) — high chop & theta decay risk.`
              : `R1 (${r1}) and S1 (${s1}) are only ${wallSpan} pts apart — tiny scalp corridor.`,
          severity: 'danger',
        })
      } else if (distToR1 != null && distToR1 < strikeStep) {
        failureRules.push({
          id: 'span',
          label: `Tight Room to R1 (${Math.round(distToR1)} pts)`,
          detail: `Spot is already close to R1 (${r1}); limited upside for fresh CE.`,
          severity: 'warn',
        })
      } else {
        failureRules.push({
          id: 'span',
          label: `Healthy Corridor (${wallSpan} pts)`,
          detail: `Clean ${wallSpan} pts gap between S1 (${s1}) and R1 (${r1}).`,
          severity: 'ok',
        })
      }
    }

    if (distToS1 != null && distToS1 > strikeStep * 0.8) {
      failureRules.push({
        id: 'location',
        label: `Far From S1 (+${Math.round(distToS1)} pts)`,
        detail: `Spot is ${Math.round(distToS1)} pts above S1 (${s1}) — chasing mid-range lowers R:R; wait near ${s1}.`,
        severity: 'warn',
      })
    } else if (distToS1 != null && invalidationPrice != null && spot > invalidationPrice) {
      failureRules.push({
        id: 'location',
        label: 'At Support Location',
        detail:
          distToS1 >= 0
            ? `Spot is ${Math.round(distToS1)} pts above S1 (${s1}) — close to invalidation, tight SL possible.`
            : `Spot dipping ${Math.abs(Math.round(distToS1))} pts below S1 — only enter CE on reclaim.`,
        severity: 'ok',
      })
    }
  }

  // Build descending butterfly ladder (up to 13 strikes centered on ATM)
  let windowRows = sortedAsc
  if (sortedAsc.length > 13 && atmStrike != null) {
    const atmIdx = Math.max(
      0,
      sortedAsc.findIndex((r) => r.strike === atmStrike)
    )
    const start = Math.max(0, Math.min(sortedAsc.length - 13, atmIdx - 6))
    windowRows = sortedAsc.slice(start, start + 13)
  }
  const maxBarOI = Math.max(
    1,
    ...windowRows.map((r) => Math.max(r.call_oi, r.put_oi))
  )
  const ladderRows: OILadderRow[] = [...windowRows]
    .sort((a, b) => b.strike - a.strike)
    .map((r) => ({
      ...r,
      isAtm: atmStrike != null && r.strike === atmStrike,
      isR1: r1 != null && r.strike === r1,
      isR2: r2 != null && r.strike === r2 && r2 !== r1,
      isS1: s1 != null && r.strike === s1,
      isS2: s2 != null && r.strike === s2 && s2 !== s1,
      callPct: Math.max(0, Math.min(100, (r.call_oi / maxBarOI) * 100)),
      putPct: Math.max(0, Math.min(100, (r.put_oi / maxBarOI) * 100)),
    }))

  return {
    spot,
    atmStrike,
    strikeStep,
    r1,
    r2,
    s1,
    s2,
    totalCallOI,
    totalPutOI,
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
  }
}
