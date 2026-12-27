/**
 * Indian brokerage + statutory charges, net-MTM estimation, and option
 * buying-power helpers for the Scalping terminal.
 *
 * Statutory rates reflect April 2026 Indian exchange/government circulars:
 *  - Options: STT 0.15% (sell), Exchange 0.03553% NSE / 0.0325% BSE, Stamp 0.003% (buy)
 *  - Futures: STT 0.05% (sell), Exchange 0.00183% NSE / 0.0015% BSE, Stamp 0.002% (buy)
 *  - Equity Intraday: STT 0.025% (sell), Exchange 0.00307%, Stamp 0.003% (buy)
 *  - SEBI turnover: 0.0001% (₹10/Cr) + GST 18% on (Brokerage + Exchange + SEBI)
 */
import { isKnownScalpingExchange, scalpingScopeKey } from '@/lib/scalpingScope'

export type BrokerageRate = 0 | 20

export const BROKERAGE_RATE_CHANGE_EVENT = 'oa-scalp-brokerage-change'

const ZERO_BROKERAGE_BROKERS = new Set([
  'shoonya',
  'finvasia',
  'flattrade',
  'mstock',
  'sahi',
  'wisdom',
])

export function defaultBrokeragePerOrder(broker?: string | null): BrokerageRate {
  const b = (broker || '').trim().toLowerCase()
  if (!b) return 20
  return ZERO_BROKERAGE_BROKERS.has(b) ? 0 : 20
}

export function brokerageStorageKey(brokerName?: string | null): string {
  return `oa-scalp-brokerage:${(brokerName || 'default').trim().toLowerCase()}`
}

export function parseBrokerageRate(value: unknown): BrokerageRate | null {
  if (value === 0 || value === '0') return 0
  if (value === 20 || value === '20') return 20
  return null
}

export function loadBrokerageRate(brokerName?: string | null): BrokerageRate {
  try {
    const saved = localStorage.getItem(brokerageStorageKey(brokerName))
    const parsed = parseBrokerageRate(saved)
    if (parsed !== null) return parsed
  } catch {
    // ignore storage errors
  }
  return defaultBrokeragePerOrder(brokerName)
}

export function saveBrokerageRate(
  brokerName: string | null | undefined,
  rate: BrokerageRate
): void {
  const key = brokerageStorageKey(brokerName)
  try {
    localStorage.setItem(key, String(rate))
  } catch {
    return
  }
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(BROKERAGE_RATE_CHANGE_EVENT, { detail: { key, rate } })
      )
    }
  } catch {
    // ignore event dispatch errors
  }
}

export function subscribeBrokerageRate(
  brokerName: string | null | undefined,
  onChange: (rate: BrokerageRate) => void
): () => void {
  if (typeof window === 'undefined') return () => {}

  const key = brokerageStorageKey(brokerName)
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return
    const parsed = event.key === null ? null : parseBrokerageRate(event.newValue)
    onChange(parsed ?? defaultBrokeragePerOrder(brokerName))
  }
  const handleLocalChange = (event: Event) => {
    const detail = (event as CustomEvent<{ key?: string; rate?: unknown }>).detail
    if (!detail || detail.key !== key) return
    const parsed = parseBrokerageRate(detail.rate)
    if (parsed !== null) onChange(parsed)
  }

  window.addEventListener('storage', handleStorage)
  window.addEventListener(BROKERAGE_RATE_CHANGE_EVENT, handleLocalChange)
  return () => {
    window.removeEventListener('storage', handleStorage)
    window.removeEventListener(BROKERAGE_RATE_CHANGE_EVENT, handleLocalChange)
  }
}

export interface ChargeTradeFill {
  orderid?: string
  symbol: string
  action: string
  quantity: number
  average_price?: number
  exchange?: string
  product?: string
}

export interface ChargesBreakdown {
  executedOrders: number
  buyTurnover: number
  sellTurnover: number
  totalTurnover: number
  brokeragePerOrder: BrokerageRate
  brokerage: number
  stt: number
  exchangeAndSebi: number
  stampDuty: number
  gst: number
  totalCharges: number
}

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

export type ChargeTradeIssue = 'malformed-trade' | 'unknown-exchange'

export type ChargeTradeValidation =
  | { ok: true }
  | { ok: false; reason: ChargeTradeIssue }

export function validateChargeTrade(trade: ChargeTradeFill): ChargeTradeValidation {
  if (!trade || typeof trade !== 'object') return { ok: false, reason: 'malformed-trade' }

  const symbol = typeof trade.symbol === 'string' ? trade.symbol.trim() : ''
  if (!symbol) return { ok: false, reason: 'malformed-trade' }

  const exchange = typeof trade.exchange === 'string' ? trade.exchange.trim().toUpperCase() : ''
  if (!exchange) return { ok: false, reason: 'malformed-trade' }
  if (!isKnownScalpingExchange(exchange)) return { ok: false, reason: 'unknown-exchange' }

  const product = typeof trade.product === 'string' ? trade.product.trim() : ''
  if (!product) return { ok: false, reason: 'malformed-trade' }

  const rawOrderid = trade.orderid as unknown
  const orderid =
    typeof rawOrderid === 'string' || typeof rawOrderid === 'number'
      ? String(rawOrderid).trim()
      : ''
  if (!orderid) return { ok: false, reason: 'malformed-trade' }

  const action = typeof trade.action === 'string' ? trade.action.trim().toUpperCase() : ''
  if (action !== 'BUY' && action !== 'SELL') return { ok: false, reason: 'malformed-trade' }

  const rawQty = parseStrictNumber(trade.quantity)
  if (rawQty === null || Math.abs(rawQty) <= 0) {
    return { ok: false, reason: 'malformed-trade' }
  }

  const rawPrice = parseStrictNumber(trade.average_price)
  if (rawPrice === null || rawPrice <= 0) {
    return { ok: false, reason: 'malformed-trade' }
  }

  return { ok: true }
}

function classifyInstrument(
  symbol: string,
  exchange?: string
): 'OPT' | 'FUT' | 'EQ' {
  const ex = (exchange || '').trim().toUpperCase()
  const sym = (symbol || '').trim().toUpperCase()
  if (ex === 'NSE' || ex === 'BSE') return 'EQ'
  if (sym.endsWith('CE') || sym.endsWith('PE')) return 'OPT'
  if (sym.endsWith('FUT')) return 'FUT'
  if (ex === 'NFO' || ex === 'BFO' || ex === 'MCX' || ex === 'CDS') return 'OPT'
  return 'EQ'
}

export function computeScalpingCharges(
  trades: readonly ChargeTradeFill[],
  brokeragePerOrder: BrokerageRate
): ChargesBreakdown {
  let buyTurnover = 0
  let sellTurnover = 0
  let stt = 0
  let exchangeTxn = 0
  let sebi = 0
  let stampDuty = 0

  const uniqueOrders = new Set<string>()

  for (let i = 0; i < trades.length; i += 1) {
    const t = trades[i]
    const qty = Math.abs(Number(t.quantity) || 0)
    const price = Math.max(0, Number(t.average_price) || 0)
    if (qty <= 0 || price <= 0) continue

    const oid = (t.orderid || '').trim()
    uniqueOrders.add(oid || `fill-${i}`)

    const val = qty * price
    const action = (t.action || '').trim().toUpperCase()
    const isBuy = action === 'BUY'
    const isSell = action === 'SELL'
    if (isBuy) buyTurnover += val
    else if (isSell) sellTurnover += val

    const ex = (t.exchange || '').trim().toUpperCase()
    const kind = classifyInstrument(t.symbol, ex)
    const isBse = ex === 'BSE' || ex === 'BFO'

    if (kind === 'OPT') {
      if (isSell) stt += val * 0.0015
      exchangeTxn += val * (isBse ? 0.000325 : 0.0003553)
      if (isBuy) stampDuty += val * 0.00003
    } else if (kind === 'FUT') {
      if (isSell) stt += val * 0.0005
      exchangeTxn += val * (isBse ? 0.000015 : 0.0000183)
      if (isBuy) stampDuty += val * 0.00002
    } else {
      if (isSell) stt += val * 0.00025
      exchangeTxn += val * (isBse ? 0.0000375 : 0.0000307)
      if (isBuy) stampDuty += val * 0.00003
    }

    sebi += val * 0.000001
  }

  const executedOrders = uniqueOrders.size
  const brokerage = executedOrders * brokeragePerOrder
  const gst = (brokerage + exchangeTxn + sebi) * 0.18
  const sttRounded = Math.round(stt)
  const exchangeAndSebi = exchangeTxn + sebi
  const stampRounded = Math.round(stampDuty)
  const totalCharges = brokerage + sttRounded + exchangeAndSebi + stampRounded + gst

  return {
    executedOrders,
    buyTurnover,
    sellTurnover,
    totalTurnover: buyTurnover + sellTurnover,
    brokeragePerOrder,
    brokerage,
    stt: sttRounded,
    exchangeAndSebi,
    stampDuty: stampRounded,
    gst,
    totalCharges,
  }
}

export type NetMtmUnavailableReason =
  | 'sources-unavailable'
  | 'malformed-trade'
  | 'malformed-position'
  | 'malformed-scope'
  | 'unknown-exchange'
  | 'incomplete-position-fills'
  | 'scope-mismatch'

export const NET_MTM_UNAVAILABLE_REASON_TEXT: Record<NetMtmUnavailableReason, string> = {
  'sources-unavailable':
    'position, trade, or tracked-instrument data is still loading or unavailable',
  'malformed-trade': 'one or more trade rows are incomplete or malformed',
  'malformed-position': 'one or more position rows are incomplete or malformed',
  'malformed-scope': 'the tracked-instrument scope contains malformed rows',
  'unknown-exchange': 'a trade or position uses an unsupported exchange',
  'incomplete-position-fills':
    'open or carried-forward positions are missing matching fills in the charge scope',
  'scope-mismatch': 'gross MTM and charge rows do not cover the same scope',
}

export interface NetMtmPositionRow {
  symbol: string
  exchange: string
  product: string
  netQty: number
  buyQty: number
  sellQty: number
  totalPnl: number
  avgPrice: number
  ltp: number
}

export type NetMtmSummary =
  | {
      status: 'estimated'
      grossMtm: number
      charges: ChargesBreakdown
      netMtm: number
    }
  | {
      status: 'unavailable'
      grossMtm: number | null
      charges: null
      netMtm: null
      reason: NetMtmUnavailableReason
    }

export interface NetMtmOptions {
  sourcesReady?: boolean
  scopeIssue?: NetMtmUnavailableReason | null
  positionRows?: readonly NetMtmPositionRow[]
}

function unavailableNetMtm(
  reason: NetMtmUnavailableReason,
  grossMtm: number | null = null
): NetMtmSummary {
  return {
    status: 'unavailable',
    grossMtm,
    charges: null,
    netMtm: null,
    reason,
  }
}

function finiteOrNull(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null
}

function validateNetMtmPositionRow(
  row: NetMtmPositionRow
): NetMtmUnavailableReason | null {
  if (!row || typeof row !== 'object') return 'malformed-position'
  const symbol = typeof row.symbol === 'string' ? row.symbol.trim() : ''
  const exchange = typeof row.exchange === 'string' ? row.exchange.trim().toUpperCase() : ''
  const product = typeof row.product === 'string' ? row.product.trim() : ''
  if (!symbol || !exchange || !product) return 'malformed-position'
  if (!isKnownScalpingExchange(exchange)) return 'unknown-exchange'

  const numeric = [row.netQty, row.buyQty, row.sellQty, row.totalPnl, row.avgPrice, row.ltp]
  if (!numeric.every((value) => Number.isFinite(value))) return 'malformed-position'
  if (row.netQty !== 0 && (!(row.avgPrice > 0) || !(row.ltp > 0))) return 'malformed-position'
  if (row.buyQty < 0 || row.sellQty < 0) return 'malformed-position'
  return null
}

/**
 * Estimate net MTM only when the charge scope is fully established and matches
 * the gross MTM positions. The result is a discriminated union: unavailable
 * results never expose a numeric net MTM.
 */
export function computeNetMtm(
  grossMtm: number | null,
  trades: readonly ChargeTradeFill[],
  brokeragePerOrder: BrokerageRate,
  options: NetMtmOptions | boolean = {}
): NetMtmSummary {
  const opts: NetMtmOptions = typeof options === 'boolean' ? { sourcesReady: !options } : options
  const { sourcesReady = true, scopeIssue = null, positionRows } = opts

  if (!sourcesReady) return unavailableNetMtm('sources-unavailable', null)
  if (scopeIssue) {
    return unavailableNetMtm(
      scopeIssue,
      scopeIssue === 'incomplete-position-fills' ? finiteOrNull(grossMtm) : null
    )
  }
  if (grossMtm === null || !Number.isFinite(grossMtm)) {
    return unavailableNetMtm('malformed-position', null)
  }
  if (!positionRows) return unavailableNetMtm('scope-mismatch', null)

  const fillQtyByKey = new Map<string, { buyQty: number; sellQty: number }>()
  for (const trade of trades) {
    const validation = validateChargeTrade(trade)
    if (!validation.ok) {
      return unavailableNetMtm(validation.reason, null)
    }
    const key = scalpingScopeKey(trade.symbol, trade.exchange || '', trade.product)
    const qty = Math.abs(Number(trade.quantity))
    const bucket = fillQtyByKey.get(key) ?? { buyQty: 0, sellQty: 0 }
    if (trade.action.trim().toUpperCase() === 'BUY') bucket.buyQty += qty
    else bucket.sellQty += qty
    fillQtyByKey.set(key, bucket)
  }

  const rowMap = new Map<string, NetMtmPositionRow>()
  let totalRowPnl = 0
  for (const row of positionRows) {
    const rowIssue = validateNetMtmPositionRow(row)
    if (rowIssue) return unavailableNetMtm(rowIssue, null)
    const key = scalpingScopeKey(row.symbol, row.exchange, row.product)
    if (rowMap.has(key)) return unavailableNetMtm('scope-mismatch', null)
    rowMap.set(key, row)
    totalRowPnl += row.totalPnl
  }

  if (!Number.isFinite(totalRowPnl) || Math.abs(totalRowPnl - grossMtm) > 1e-4) {
    return unavailableNetMtm('scope-mismatch', null)
  }

  for (const key of fillQtyByKey.keys()) {
    if (!rowMap.has(key)) return unavailableNetMtm('scope-mismatch', null)
  }

  for (const row of positionRows) {
    const key = scalpingScopeKey(row.symbol, row.exchange, row.product)
    const fill = fillQtyByKey.get(key) ?? { buyQty: 0, sellQty: 0 }
    if (
      Math.abs(row.buyQty - fill.buyQty) > 1e-6 ||
      Math.abs(row.sellQty - fill.sellQty) > 1e-6
    ) {
      return unavailableNetMtm('scope-mismatch', null)
    }
    if (Math.abs(row.netQty - (fill.buyQty - fill.sellQty)) > 1e-6) {
      return unavailableNetMtm('incomplete-position-fills', grossMtm)
    }
  }

  const charges = computeScalpingCharges(trades, brokeragePerOrder)
  return {
    status: 'estimated',
    grossMtm,
    charges,
    netMtm: grossMtm - charges.totalCharges,
  }
}

export interface MaxAffordableResult {
  costPerUnit: number
  maxUnits: number
  maxQty: number
  selectedCost: number
  fitsSelected: boolean
  shortfall: number
}

/**
 * Compute max affordable lots (for options) or shares (for equity) given free cash.
 */
export function computeMaxAffordable(params: {
  availableCash: number
  ltp: number
  lotsize: number
  selectedUnits: number
  isEquity?: boolean
}): MaxAffordableResult | null {
  const { availableCash, ltp, lotsize, selectedUnits, isEquity = false } = params
  if (!Number.isFinite(ltp) || ltp <= 0) return null
  const safeCash = Math.max(0, Number.isFinite(availableCash) ? availableCash : 0)
  const unitSize = isEquity ? 1 : Math.max(1, Math.floor(lotsize || 0))
  if (!isEquity && !(lotsize > 0)) return null

  const costPerUnit = ltp * unitSize
  const maxUnits = costPerUnit > 0 ? Math.floor(safeCash / costPerUnit) : 0
  const maxQty = maxUnits * unitSize
  const selectedCost = Math.max(1, selectedUnits) * costPerUnit
  const fitsSelected = safeCash >= selectedCost
  const shortfall = fitsSelected ? 0 : selectedCost - safeCash

  return {
    costPerUnit,
    maxUnits,
    maxQty,
    selectedCost,
    fitsSelected,
    shortfall,
  }
}
