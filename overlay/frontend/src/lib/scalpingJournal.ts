/**
 * Pure helpers for the Scalping Daily Journal: IST day keys, date labels, and
 * the auto-saved snapshot builder. The journal persists one row per IST
 * trading day (net-P&L stats + free-form notes) via /scalping/api/journal.
 */
import type { NetMtmSummary } from '@/lib/scalpingCharges'
import type { SessionScorecard, TradeSessionRow } from '@/lib/scalpingBooks'
import type { JournalSnapshot } from '@/types/scalping'

/** +05:30 — India Standard Time offset from UTC. */
export const IST_OFFSET_MS = 5 * 60 * 60 * 1000 + 30 * 60 * 1000

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

function parseIsoDateParts(date: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  return { y, m, d }
}

/** Current IST calendar date as YYYY-MM-DD (the journal's day key). */
export function istDateString(d: Date = new Date()): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** 'Sun, 27 Dec 2026' — deterministic, host-timezone independent. */
export function formatJournalDateLabel(date: string): string {
  const parts = parseIsoDateParts(date)
  if (!parts) return date
  const { y, m, d } = parts
  const weekday = WEEKDAYS_SHORT[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return `${weekday}, ${d} ${MONTHS_SHORT[m - 1]} ${y}`
}

/** '27 Dec' — for the compact day chips. */
export function formatJournalShortDate(date: string): string {
  const parts = parseIsoDateParts(date)
  if (!parts) return date
  return `${parts.d} ${MONTHS_SHORT[parts.m - 1]}`
}

/**
 * Build the day's snapshot from live terminal state. Scorecard numbers follow
 * the net basis whenever the sessions carry charge estimates; day-level
 * netMtm/charges stay null when the net-MTM estimate was unavailable. The
 * snapshot is deterministic (no timestamps), so autosave change detection can
 * compare it as a JSON string; the server stamps the row's updated_at.
 */
export function buildJournalSnapshot(input: {
  netMtm: NetMtmSummary
  scorecard: SessionScorecard
  tradeSessions: readonly TradeSessionRow[]
}): JournalSnapshot {
  const { netMtm, scorecard, tradeSessions } = input
  const estimated = netMtm.status === 'estimated'
  const charges = estimated ? netMtm.charges : null
  return {
    version: 1,
    grossMtm: netMtm.grossMtm,
    netMtm: estimated ? netMtm.netMtm : null,
    chargesTotal: charges ? charges.totalCharges : null,
    charges: charges
      ? {
          executedOrders: charges.executedOrders,
          brokerage: charges.brokerage,
          stt: charges.stt,
          exchangeAndSebi: charges.exchangeAndSebi,
          stampDuty: charges.stampDuty,
          gst: charges.gst,
          totalCharges: charges.totalCharges,
          brokeragePerOrder: charges.brokeragePerOrder,
        }
      : null,
    closedTrades: scorecard.closedCount,
    wins: scorecard.wins,
    losses: scorecard.losses,
    winRatePct: scorecard.winRatePct,
    bestTradePnl: scorecard.bestTradePnl,
    worstTradePnl: scorecard.worstTradePnl,
    scorecardBasis: scorecard.basis,
    openTrades: tradeSessions.filter((s) => s.isOpen).length,
    totalTrades: tradeSessions.length,
  }
}
