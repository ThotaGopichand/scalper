/**
 * Pure Indian brokerage + statutory charges & option buying-power helpers
 * for the Scalping Capital & Charges tab.
 *
 * Statutory rates reflect April 2026 Indian exchange/government circulars:
 *  - Options: STT 0.15% (sell), Exchange 0.03553% NSE / 0.0325% BSE, Stamp 0.003% (buy)
 *  - Futures: STT 0.05% (sell), Exchange 0.00183% NSE / 0.0015% BSE, Stamp 0.002% (buy)
 *  - Equity Intraday: STT 0.025% (sell), Exchange 0.00307%, Stamp 0.003% (buy)
 *  - SEBI turnover: 0.0001% (₹10/Cr) + GST 18% on (Brokerage + Exchange + SEBI)
 */

export type BrokerageRate = 0 | 20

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

export interface ChargeTradeFill {
  orderid?: string
  symbol: string
  action: string
  quantity: number
  average_price?: number
  exchange?: string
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
