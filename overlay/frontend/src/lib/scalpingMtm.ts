import type { SLState } from '@/hooks/useTrailingSL'
import { parseBookTimestampMs } from '@/lib/scalpingBooks'
import {
  type BrokerageRate,
  type NetMtmSummary,
  type NetMtmUnavailableReason,
  computeNetMtm,
  validateChargeTrade,
} from '@/lib/scalpingCharges'
import { buildPositionRows } from '@/lib/scalpingRows'
import {
  isKnownScalpingExchange,
  normalizeScalpingScopePart,
  scalpingScopeKey,
} from '@/lib/scalpingScope'
import type { ScalpingPositionRow } from '@/types/scalping'
import type { Position, Trade } from '@/types/trading'

function parseStrictNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export interface ScalpingTrackedScopeFlags {
  hasMalformedRow: boolean
  hasUnknownExchange: boolean
}

export interface BuildScalpingDisplayInput {
  positions: readonly Position[]
  trades: readonly Trade[]
  trackedKeys: ReadonlySet<string>
  trackedScope: ScalpingTrackedScopeFlags
  slMap: Record<string, SLState>
  liveLtp?: (symbol: string, exchange: string) => number | undefined
  brokeragePerOrder: BrokerageRate
  sourcesReady: boolean
  isToday: (ts?: string) => boolean
}

export interface BuildScalpingDisplayResult {
  scopedTrades: Trade[]
  displayPositionRows: ScalpingPositionRow[]
  grossMtm: number
  scopeIssue: NetMtmUnavailableReason | null
  netMtm: NetMtmSummary
}

/**
 * Build the display-only MTM view using one shared scope for both gross MTM
 * and charge estimation. Existing execution/risk paths continue to use their
 * own position rows; this result is for displayed MTM/net MTM only.
 */
export function buildScalpingDisplayMtm(
  input: BuildScalpingDisplayInput
): BuildScalpingDisplayResult {
  const {
    positions,
    trades,
    trackedKeys,
    trackedScope,
    slMap,
    liveLtp,
    brokeragePerOrder,
    sourcesReady,
    isToday,
  } = input

  let scopeIssue: NetMtmUnavailableReason | null = trackedScope.hasUnknownExchange
    ? 'unknown-exchange'
    : trackedScope.hasMalformedRow
      ? 'malformed-scope'
      : null

  const scopedTrades: Trade[] = []
  for (const trade of trades) {
    if (!trade || typeof trade !== 'object') {
      scopeIssue = scopeIssue ?? 'malformed-trade'
      continue
    }
    const symbol = normalizeScalpingScopePart(trade.symbol)
    const exchange = normalizeScalpingScopePart(trade.exchange)
    const product = normalizeScalpingScopePart(trade.product)
    if (!symbol || !exchange || !product) {
      scopeIssue = scopeIssue ?? 'malformed-trade'
      continue
    }
    if (!isKnownScalpingExchange(exchange)) {
      scopeIssue = scopeIssue ?? 'unknown-exchange'
      continue
    }
    const key = scalpingScopeKey(symbol, exchange, product)
    if (!trackedKeys.has(key)) continue
    if (typeof trade.timestamp !== 'string' || parseBookTimestampMs(trade.timestamp) <= 0) {
      scopeIssue = scopeIssue ?? 'malformed-trade'
      continue
    }
    if (!isToday(trade.timestamp)) continue

    const validation = validateChargeTrade(trade)
    if (!validation.ok) {
      scopeIssue = scopeIssue ?? validation.reason
    }
    scopedTrades.push(trade)
  }

  const scopedPositions: Position[] = []
  for (const position of positions) {
    if (!position || typeof position !== 'object') {
      scopeIssue = scopeIssue ?? 'malformed-position'
      continue
    }
    const symbol = normalizeScalpingScopePart(position.symbol)
    const exchange = normalizeScalpingScopePart(position.exchange)
    const product = normalizeScalpingScopePart(position.product)
    if (!symbol || !exchange || !product) {
      scopeIssue = scopeIssue ?? 'malformed-position'
      continue
    }
    if (!isKnownScalpingExchange(exchange)) {
      scopeIssue = scopeIssue ?? 'unknown-exchange'
      continue
    }
    const key = scalpingScopeKey(symbol, exchange, product)
    if (!trackedKeys.has(key)) continue

    const qty = parseStrictNumber(position.quantity)
    if (qty === null) {
      scopeIssue = scopeIssue ?? 'malformed-position'
      continue
    }
    if (qty !== 0) {
      const avg = parseStrictNumber(position.average_price)
      if (avg === null || avg <= 0) {
        scopeIssue = scopeIssue ?? 'malformed-position'
        continue
      }
    }
    const hasLtp = position.ltp != null && String(position.ltp).trim() !== ''
    if (hasLtp) {
      const ltp = parseStrictNumber(position.ltp)
      if (ltp === null || ltp < 0) {
        scopeIssue = scopeIssue ?? 'malformed-position'
        continue
      }
    }
    scopedPositions.push(position)
  }

  const displayPositionRows = buildPositionRows(
    scopedPositions,
    scopedTrades,
    slMap,
    liveLtp,
    trackedKeys
  )
  const grossMtm = displayPositionRows.reduce((sum, row) => sum + row.totalPnl, 0)
  const netMtm = computeNetMtm(grossMtm, scopedTrades, brokeragePerOrder, {
    sourcesReady,
    scopeIssue,
    positionRows: displayPositionRows,
  })

  return {
    scopedTrades,
    displayPositionRows,
    grossMtm,
    scopeIssue,
    netMtm,
  }
}
