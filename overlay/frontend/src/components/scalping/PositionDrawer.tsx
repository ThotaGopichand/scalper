import {
  Activity,
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  buildTradeSessions,
  computeSessionScorecard,
  sortOrdersByTimeDesc,
} from '@/lib/scalpingBooks'
import {
  type BrokerageRate,
  computeMaxAffordable,
  computeScalpingCharges,
  defaultBrokeragePerOrder,
} from '@/lib/scalpingCharges'
import { priceDecimals } from '@/lib/scalpingPrice'
import type { ScalpingPositionRow } from '@/types/scalping'

export interface DrawerOrderRow {
  orderid: string
  symbol: string
  action: string
  quantity: number
  pricetype: string
  order_status: string
  timestamp?: string
  price?: number
}

export interface DrawerTradeRow {
  orderid: string
  symbol: string
  action: string
  quantity: number
  average_price?: number
  exchange?: string
  product?: string
  timestamp?: string
}

export interface CapitalFundsSnapshot {
  availablecash: number
  utiliseddebits: number
  collateral: number
  openingCapital?: number | null
}

export interface CapitalBuyLeg {
  label: string
  side: 'CE' | 'PE' | 'SINGLE'
  symbol: string
  exchange: string
  ltp?: number | null
  lotsize: number
  selectedUnits: number
  isEquity?: boolean
  isFutures?: boolean
}

export type DrawerTab = 'positions' | 'orders' | 'trades' | 'capital'
type OrdersFilter = 'all' | 'complete' | 'issues'
type TradesView = 'trades' | 'summary' | 'fills'

interface PositionDrawerProps {
  open: boolean
  onClose: () => void
  activeTab?: DrawerTab
  onTabChange?: (tab: DrawerTab) => void
  positionRows: ScalpingPositionRow[]
  orders: DrawerOrderRow[]
  trades: DrawerTradeRow[]
  mtm: number
  onCloseRow: (row: ScalpingPositionRow) => void
  onCloseHalf?: (row: ScalpingPositionRow) => void
  onBreakevenSL?: (row: ScalpingPositionRow) => void
  lotSizeForRow?: (row: ScalpingPositionRow) => number | null | undefined
  onEditSL: (row: ScalpingPositionRow) => void
  onCancelAll: () => void
  onCloseAll: () => void
  closingKeys?: Set<string>
  closingAll?: boolean
  brokerName?: string | null
  appMode?: string
  funds?: CapitalFundsSnapshot | null
  fundsLoading?: boolean
  onRefreshFunds?: () => void
  capitalBuyLegs?: CapitalBuyLeg[]
}

export interface ParsedOptionSymbol {
  kind: 'CE' | 'PE' | 'OTHER'
  display: string
  subtitle: string
}

export function parseContractLabel(symbol: string): ParsedOptionSymbol {
  const clean = (symbol || '').trim().toUpperCase()
  const match = clean.match(/^([A-Z]+?)(\d{2}[A-Z]{3}\d{2})(\d+(?:\.\d+)?)(CE|PE)$/)
  if (match) {
    const [, root, expiry, strike, opt] = match
    return {
      kind: opt as 'CE' | 'PE',
      display: `${strike} ${opt}`,
      subtitle: `${root} ${expiry}`,
    }
  }
  if (/\dCE$/.test(clean)) return { kind: 'CE', display: clean, subtitle: '' }
  if (/\dPE$/.test(clean)) return { kind: 'PE', display: clean, subtitle: '' }
  return { kind: 'OTHER', display: clean || symbol, subtitle: '' }
}

export function normalizeOrderCategory(
  status?: string
): 'complete' | 'cancelled' | 'rejected' | 'open' {
  const s = (status || '').trim().toLowerCase()
  if (s === 'complete' || s === 'filled' || s === 'executed' || s === 'traded') return 'complete'
  if (s === 'cancelled' || s === 'canceled') return 'cancelled'
  if (s === 'rejected') return 'rejected'
  return 'open'
}

export function formatShortTime(ts?: string): string {
  if (!ts) return ''
  const m = ts.match(/(\d{2}:\d{2}:\d{2})/)
  return m ? m[1] : ts.slice(0, 12)
}

function ContractTypeIcon({ kind }: { kind: ParsedOptionSymbol['kind'] }) {
  if (kind === 'CE') {
    return (
      <span
        title="Call Option (CE)"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#003824]/80 text-[#4EDEA3]"
      >
        <TrendingUp className="h-3.5 w-3.5" />
      </span>
    )
  }
  if (kind === 'PE') {
    return (
      <span
        title="Put Option (PE)"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#410002]/80 text-[#FFB4AB]"
      >
        <TrendingDown className="h-3.5 w-3.5" />
      </span>
    )
  }
  return (
    <span
      title="Futures / Equity"
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#262A31] text-[#86948A]"
    >
      <Activity className="h-3.5 w-3.5" />
    </span>
  )
}

function OrderStatusPill({ status }: { status?: string }) {
  const cat = normalizeOrderCategory(status)
  const label = (status || 'OPEN').toUpperCase()
  if (cat === 'complete') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-[#003824]/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4EDEA3]">
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        {label}
      </span>
    )
  }
  if (cat === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-[#262A31] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#BBCABF]">
        <Ban className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
        {label}
      </span>
    )
  }
  if (cat === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-[#410002] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#FFB4AB]">
        <AlertCircle className="h-3 w-3 shrink-0 text-[#EF4444]" />
        {label}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-[#2A1700] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#FFB95F]">
      <Clock className="h-3 w-3 shrink-0" />
      {label}
    </span>
  )
}

function formatInrSigned(value: number): string {
  const sign = value >= 0 ? '+' : '−'
  return `${sign}₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatInr(value: number, decimals = 2): string {
  return `₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`
}

function loadBrokerageRate(brokerName?: string | null): BrokerageRate {
  const key = `oa-scalp-brokerage:${(brokerName || 'default').trim().toLowerCase()}`
  try {
    const saved = localStorage.getItem(key)
    if (saved === '0') return 0
    if (saved === '20') return 20
  } catch {
    // ignore storage errors
  }
  return defaultBrokeragePerOrder(brokerName)
}

export function PositionDrawer({
  open,
  onClose,
  activeTab,
  onTabChange,
  positionRows,
  orders,
  trades,
  mtm,
  onCloseRow,
  onCloseHalf,
  onBreakevenSL,
  lotSizeForRow,
  onEditSL,
  onCancelAll,
  onCloseAll,
  closingKeys,
  closingAll = false,
  brokerName,
  appMode,
  funds,
  fundsLoading = false,
  onRefreshFunds,
  capitalBuyLegs,
}: PositionDrawerProps) {
  const [internalTab, setInternalTab] = useState<DrawerTab>('positions')
  const tab = activeTab ?? internalTab
  const selectTab = (next: DrawerTab) => {
    if (onTabChange) onTabChange(next)
    else setInternalTab(next)
    if (next === 'capital') onRefreshFunds?.()
  }
  const [ordersFilter, setOrdersFilter] = useState<OrdersFilter>('all')
  const [tradesView, setTradesView] = useState<TradesView>('trades')
  const [brokerageRate, setBrokerageRate] = useState<BrokerageRate>(() =>
    loadBrokerageRate(brokerName)
  )

  useEffect(() => {
    setBrokerageRate(loadBrokerageRate(brokerName))
  }, [brokerName])

  const handleBrokerageChange = (rate: BrokerageRate) => {
    setBrokerageRate(rate)
    const key = `oa-scalp-brokerage:${(brokerName || 'default').trim().toLowerCase()}`
    try {
      localStorage.setItem(key, String(rate))
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const openRows = positionRows.filter((r) => r.netQty !== 0)
  const tradeSummaryRows = positionRows.filter(
    (r) => r.buyQty > 0 || r.sellQty > 0 || r.netQty !== 0
  )
  const sortedOrders = sortOrdersByTimeDesc(orders)
  const sortedFills = sortOrdersByTimeDesc(trades)
  const tradeSessions = buildTradeSessions(trades, positionRows)
  const scorecard = computeSessionScorecard(tradeSessions)
  const completeOrdersCount = sortedOrders.filter(
    (o) => normalizeOrderCategory(o.order_status) === 'complete'
  ).length
  const issueOrdersCount = sortedOrders.filter((o) => {
    const cat = normalizeOrderCategory(o.order_status)
    return cat === 'cancelled' || cat === 'rejected'
  }).length
  const filteredOrders = sortedOrders.filter((o) => {
    if (ordersFilter === 'all') return true
    const cat = normalizeOrderCategory(o.order_status)
    if (ordersFilter === 'complete') return cat === 'complete'
    return cat === 'cancelled' || cat === 'rejected'
  })

  const totalRealized = positionRows.reduce((a, r) => a + r.realizedPnl, 0)
  const totalUnrealized = positionRows.reduce((a, r) => a + r.unrealizedPnl, 0)
  const charges = computeScalpingCharges(trades, brokerageRate)
  const netProfitAfterCharges = mtm - charges.totalCharges
  const availCash = funds?.availablecash ?? 0
  const usedCapital = funds?.utiliseddebits ?? 0
  const collateral = funds?.collateral ?? 0
  const baseTotal = Math.max(availCash + usedCapital, funds?.openingCapital ?? 0)
  const usedPct = baseTotal > 0 ? Math.min(100, Math.max(0, (usedCapital / baseTotal) * 100)) : 0
  const brokerBadge = (brokerName || 'BROKER').toUpperCase()

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/45" onClick={onClose}>
      <aside
        aria-label="Positions and Order Book"
        className="flex h-full w-full max-w-[440px] flex-col border-l border-[#2D3137] bg-[#181C22] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[#DFE2EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#2D3137] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[#DFE2EB]">Positions &amp; Books</h2>
            <div className="flex flex-wrap items-baseline gap-2 font-mono text-xs text-[#86948A]">
              <span>
                MTM:{' '}
                <span
                  className={mtm >= 0 ? 'font-bold text-[#4EDEA3]' : 'font-bold text-[#EF4444]'}
                >
                  {formatInrSigned(mtm)}
                </span>
              </span>
              {(totalRealized !== 0 || totalUnrealized !== 0) && (
                <span className="text-[10px]">
                  (R {formatInrSigned(totalRealized)} · U {formatInrSigned(totalUnrealized)})
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onCancelAll}
              className="h-7 border-[#2D3137] bg-[#10141A] px-2 text-xs text-[#DFE2EB] hover:bg-[#262A31]"
            >
              Cancel All · F7
            </Button>
            {openRows.length > 0 && (
              <Button
                type="button"
                size="sm"
                disabled={closingAll}
                onClick={onCloseAll}
                className="h-7 bg-[#93000A] px-2 text-xs text-[#FFDAD6] hover:bg-[#EF4444] disabled:opacity-50"
              >
                {closingAll ? 'Exiting...' : 'Exit All'}
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2D3137] bg-[#10141A] text-[#DFE2EB] hover:bg-[#262A31]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1 border-b border-[#2D3137] bg-[#10141A] p-1.5">
          <button
            type="button"
            onClick={() => selectTab('positions')}
            className={`rounded px-1 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'positions'
                ? 'bg-[#262A31] text-[#4EDEA3]'
                : 'text-[#86948A] hover:text-[#DFE2EB]'
            }`}
          >
            Positions ({openRows.length})
          </button>
          <button
            type="button"
            onClick={() => selectTab('orders')}
            className={`rounded px-1 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'orders'
                ? 'bg-[#262A31] text-[#4EDEA3]'
                : 'text-[#86948A] hover:text-[#DFE2EB]'
            }`}
          >
            Orders ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => selectTab('trades')}
            className={`rounded px-1 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'trades'
                ? 'bg-[#262A31] text-[#4EDEA3]'
                : 'text-[#86948A] hover:text-[#DFE2EB]'
            }`}
          >
            Trades ({tradeSessions.length})
          </button>
          <button
            type="button"
            onClick={() => selectTab('capital')}
            className={`rounded px-1 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'capital'
                ? 'bg-[#262A31] text-[#4EDEA3]'
                : 'text-[#86948A] hover:text-[#DFE2EB]'
            }`}
          >
            Capital
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {/* POSITIONS TAB (Clean: Open Positions Only) */}
          {tab === 'positions' &&
            (openRows.length > 0 ? (
              openRows.map((r) => {
                const dec = priceDecimals(r.exchange)
                const isUp = r.totalPnl >= 0
                const isBuySide = r.netQty > 0
                const parsed = parseContractLabel(r.symbol)
                const pts =
                  r.avgPrice > 0 && r.ltp > 0
                    ? isBuySide
                      ? r.ltp - r.avgPrice
                      : r.avgPrice - r.ltp
                    : null

                return (
                  <article
                    key={`${r.exchange}:${r.symbol}:${r.product}`}
                    className={`space-y-2 rounded-md border border-[#2D3137] border-l-2 bg-[#1C2026] p-3 ${
                      isBuySide ? 'border-l-[#10B981]' : 'border-l-[#EF4444]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <ContractTypeIcon kind={parsed.kind} />
                        <div className="min-w-0">
                          <div className="truncate font-mono text-xs font-bold text-[#DFE2EB]">
                            {parsed.display}
                          </div>
                          {parsed.subtitle && (
                            <div className="font-mono text-[10px] text-[#86948A]">
                              {parsed.subtitle} · {r.product}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`font-mono text-sm font-bold tabular-nums ${
                            isUp ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                          }`}
                        >
                          {isUp ? '+' : ''}
                          {r.totalPnl.toFixed(2)}
                        </div>
                        {pts !== null && (
                          <div
                            className={`font-mono text-[10px] tabular-nums ${
                              pts >= 0 ? 'text-[#4EDEA3]/80' : 'text-[#FFB4AB]/80'
                            }`}
                          >
                            {pts >= 0 ? '+' : ''}
                            {pts.toFixed(dec)} pts
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#86948A]">
                      <span>
                        {!parsed.subtitle && `${r.product} · `}
                        <span className={isBuySide ? 'text-[#4EDEA3]' : 'text-[#EF4444]'}>
                          {r.side} {r.netQty > 0 ? `+${r.netQty}` : r.netQty}
                        </span>
                      </span>
                      <span className="tabular-nums">
                        Avg {r.avgPrice ? r.avgPrice.toFixed(dec) : '—'} → LTP{' '}
                        <span className="font-semibold text-[#DFE2EB]">
                          {r.ltp ? r.ltp.toFixed(dec) : '—'}
                        </span>
                      </span>
                    </div>

                    {(r.sl != null || r.target != null || r.trailingStep != null) && (
                      <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                        {r.sl != null && r.sl > 0 && r.sl < 1_000_000_000 && (
                          <span className="rounded bg-[#10141A] px-1.5 py-0.5 text-[#FFB4AB]">
                            SL {r.sl.toFixed(dec)}
                          </span>
                        )}
                        {r.target != null && r.target > 0 && (
                          <span className="rounded bg-[#10141A] px-1.5 py-0.5 text-[#4EDEA3]">
                            TGT {r.target.toFixed(dec)}
                          </span>
                        )}
                        {r.trailingStep != null && (
                          <span className="rounded bg-[#10141A] px-1.5 py-0.5 text-[#FFB95F]">
                            TSL +{r.trailingStep}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[#2D3137] pt-2">
                      {(() => {
                        const rowKey = `${r.exchange}:${r.symbol}:${r.product}`
                        const rowClosing = Boolean(closingAll || closingKeys?.has(rowKey))
                        const lotSize = lotSizeForRow?.(r) ?? 0
                        const canHalf = Boolean(
                          onCloseHalf && lotSize > 0 && Math.abs(r.netQty) >= lotSize * 2
                        )
                        const inProfit =
                          r.avgPrice > 0 &&
                          r.ltp > 0 &&
                          (isBuySide ? r.ltp > r.avgPrice : r.ltp < r.avgPrice)
                        const beTolerance = priceDecimals(r.exchange) >= 4 ? 0.0025 : 0.05
                        const alreadyAtBe =
                          r.sl != null &&
                          r.sl > 0 &&
                          r.sl < 1_000_000_000 &&
                          (isBuySide
                            ? r.sl >= r.avgPrice - beTolerance
                            : r.sl <= r.avgPrice + beTolerance)
                        const canBe = Boolean(onBreakevenSL && inProfit && !alreadyAtBe)
                        return (
                          <>
                            {canBe && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                title="Move SL to breakeven (entry price)"
                                onClick={() => onBreakevenSL?.(r)}
                                className="h-6 border-[#4EDEA3]/40 bg-[#003824]/50 px-2 font-mono text-[11px] font-semibold text-[#4EDEA3] hover:bg-[#003824]"
                              >
                                BE
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => onEditSL(r)}
                              className="h-6 border-[#2D3137] bg-[#10141A] px-2 text-[11px] text-[#DFE2EB] hover:bg-[#262A31]"
                            >
                              {r.sl != null || r.target != null ? 'Edit SL/TP' : 'Set SL/TP'}
                            </Button>
                            {canHalf && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={rowClosing}
                                title="Exit half of open lots"
                                onClick={() => onCloseHalf?.(r)}
                                className="h-6 border-[#FFB95F]/40 bg-[#2A1700]/60 px-2 font-mono text-[11px] font-semibold text-[#FFB95F] hover:bg-[#3B2100] disabled:opacity-50"
                              >
                                Exit 50%
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              disabled={rowClosing}
                              onClick={() => onCloseRow(r)}
                              className="h-6 bg-[#93000A] px-2.5 text-[11px] font-semibold text-[#FFDAD6] hover:bg-[#EF4444] disabled:opacity-50"
                            >
                              {rowClosing ? 'Closing...' : 'Square Off'}
                            </Button>
                          </>
                        )
                      })()}
                    </div>
                  </article>
                )
              })
            ) : (
              <div className="space-y-2 py-10 text-center text-xs text-[#86948A]">
                <div>No open positions</div>
                {tradeSummaryRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => selectTab('trades')}
                    className="rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-1 font-mono text-[11px] text-[#4EDEA3] hover:bg-[#262A31]"
                  >
                    View {tradeSummaryRows.length} traded position(s) in Trades →
                  </button>
                )}
              </div>
            ))}

          {/* ORDERS TAB (Status Icons + CE/PE Icons + Filter Pills) */}
          {tab === 'orders' && (
            <>
              {orders.length > 0 && (
                <div className="flex items-center gap-1 pb-1">
                  <button
                    type="button"
                    onClick={() => setOrdersFilter('all')}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                      ordersFilter === 'all'
                        ? 'border-[#4EDEA3]/50 bg-[#262A31] text-[#DFE2EB]'
                        : 'border-[#2D3137] bg-[#10141A] text-[#86948A]'
                    }`}
                  >
                    All ({orders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdersFilter('complete')}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                      ordersFilter === 'complete'
                        ? 'border-[#4EDEA3]/50 bg-[#003824]/50 text-[#4EDEA3]'
                        : 'border-[#2D3137] bg-[#10141A] text-[#86948A]'
                    }`}
                  >
                    Done ({completeOrdersCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdersFilter('issues')}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                      ordersFilter === 'issues'
                        ? 'border-[#EF4444]/50 bg-[#410002]/60 text-[#FFB4AB]'
                        : 'border-[#2D3137] bg-[#10141A] text-[#86948A]'
                    }`}
                  >
                    Cxl/Rej ({issueOrdersCount})
                  </button>
                </div>
              )}
              {filteredOrders.length > 0 ? (
                filteredOrders.map((o) => {
                  const parsed = parseContractLabel(o.symbol)
                  const isBuy = (o.action || '').toUpperCase() === 'BUY'
                  const timeStr = formatShortTime(o.timestamp)
                  return (
                    <article
                      key={o.orderid}
                      className="space-y-1.5 rounded-md border border-[#2D3137] bg-[#10141A] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <ContractTypeIcon kind={parsed.kind} />
                          <span
                            className={`rounded px-1 py-0.5 font-mono text-[10px] font-bold ${
                              isBuy
                                ? 'bg-[#003824]/70 text-[#4EDEA3]'
                                : 'bg-[#410002]/80 text-[#EF4444]'
                            }`}
                          >
                            {o.action}
                          </span>
                          <span className="truncate font-mono text-xs font-semibold text-[#DFE2EB]">
                            {parsed.display}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-[#86948A]">
                            · {o.quantity}
                          </span>
                        </div>
                        <OrderStatusPill status={o.order_status} />
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10px] text-[#86948A]">
                        <span>
                          {parsed.subtitle ? `${parsed.subtitle} · ` : ''}
                          {o.pricetype}
                          {o.price && o.price > 0 ? ` @ ₹${Number(o.price).toFixed(2)}` : ''}
                        </span>
                        <span>
                          {timeStr ? `${timeStr} · ` : ''}#{o.orderid}
                        </span>
                      </div>
                    </article>
                  )
                })
              ) : (
                <div className="py-10 text-center text-xs text-[#86948A]">
                  {orders.length > 0 ? 'No orders matching filter' : 'No orders today'}
                </div>
              )}
            </>
          )}

          {/* TRADES TAB (Per Round-Trip Trade | Contract Summary | Raw Fills Toggle) */}
          {tab === 'trades' && (
            <>
              {(tradeSessions.length > 0 || tradeSummaryRows.length > 0 || sortedFills.length > 0) && (
                <div className="flex items-center justify-between pb-1">
                  <div className="inline-flex rounded border border-[#2D3137] bg-[#10141A] p-0.5">
                    <button
                      type="button"
                      onClick={() => setTradesView('trades')}
                      className={`rounded-sm px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                        tradesView === 'trades'
                          ? 'bg-[#262A31] text-[#4EDEA3]'
                          : 'text-[#86948A] hover:text-[#DFE2EB]'
                      }`}
                    >
                      Trades ({tradeSessions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTradesView('summary')}
                      className={`rounded-sm px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                        tradesView === 'summary'
                          ? 'bg-[#262A31] text-[#4EDEA3]'
                          : 'text-[#86948A] hover:text-[#DFE2EB]'
                      }`}
                    >
                      Summary ({tradeSummaryRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTradesView('fills')}
                      className={`rounded-sm px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                        tradesView === 'fills'
                          ? 'bg-[#262A31] text-[#4EDEA3]'
                          : 'text-[#86948A] hover:text-[#DFE2EB]'
                      }`}
                    >
                      Fills ({sortedFills.length})
                    </button>
                  </div>
                  <span className="font-mono text-[10px] text-[#86948A]">
                    {tradesView === 'trades'
                      ? 'Per trade'
                      : tradesView === 'summary'
                        ? 'Contract avg'
                        : 'Individual fills'}
                  </span>
                </div>
              )}

              {scorecard.closedCount > 0 && (
                <div
                  aria-label="Session Scorecard"
                  className="grid grid-cols-4 gap-1.5 rounded-md border border-[#2D3137] bg-[#10141A] p-2 font-mono text-[10px]"
                >
                  <div>
                    <div className="text-[#86948A]">Trades</div>
                    <div className="font-semibold text-[#DFE2EB]">
                      {scorecard.wins}W/{scorecard.losses}L
                    </div>
                  </div>
                  <div>
                    <div className="text-[#86948A]">Win %</div>
                    <div
                      className={`font-semibold ${
                        scorecard.winRatePct >= 50 ? 'text-[#4EDEA3]' : 'text-[#FFB95F]'
                      }`}
                    >
                      {scorecard.winRatePct}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[#86948A]">Best</div>
                    <div className="font-semibold text-[#4EDEA3] tabular-nums">
                      {formatInrSigned(scorecard.bestTradePnl)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[#86948A]">Net</div>
                    <div
                      className={`font-semibold tabular-nums ${
                        scorecard.netPnl >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                      }`}
                    >
                      {formatInrSigned(scorecard.netPnl)}
                    </div>
                  </div>
                </div>
              )}

              {tradesView === 'trades' ? (
                tradeSessions.length > 0 ? (
                  tradeSessions.map((s) => {
                    const dec = priceDecimals(s.exchange)
                    const parsed = parseContractLabel(s.symbol)
                    const isUp = s.totalPnl >= 0
                    const startStr = formatShortTime(s.startTimestamp)
                    const endStr = formatShortTime(s.endTimestamp)
                    const timeSpan =
                      startStr && endStr
                        ? startStr === endStr
                          ? startStr
                          : `${startStr} → ${endStr}`
                        : startStr || endStr

                    return (
                      <article
                        key={s.id}
                        className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <ContractTypeIcon kind={parsed.kind} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-mono text-xs font-bold text-[#DFE2EB]">
                                  {parsed.display}
                                </span>
                                <span className="rounded bg-[#10141A] px-1 py-0.5 font-mono text-[9px] font-semibold text-[#86948A]">
                                  #{s.tradeIndex}
                                </span>
                                <span
                                  className={`rounded px-1 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                                    s.isOpen
                                      ? 'bg-[#003824]/70 text-[#4EDEA3]'
                                      : 'bg-[#262A31] text-[#86948A]'
                                  }`}
                                >
                                  {s.isOpen
                                    ? `OPEN ${s.netQty > 0 ? `+${s.netQty}` : s.netQty}`
                                    : 'CLOSED'}
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-[#86948A]">
                                {timeSpan ? `${timeSpan} · ` : ''}
                                {parsed.subtitle ? `${parsed.subtitle} · ` : ''}
                                {s.product || 'NRML'}
                              </div>
                            </div>
                          </div>

                          <div className="text-right">
                            <div
                              className={`font-mono text-xs font-bold tabular-nums ${
                                isUp ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                              }`}
                            >
                              {formatInrSigned(s.totalPnl)}
                            </div>
                            {s.spreadPts !== null && (
                              <div
                                className={`font-mono text-[10px] tabular-nums ${
                                  s.spreadPts >= 0 ? 'text-[#4EDEA3]/80' : 'text-[#FFB4AB]/80'
                                }`}
                              >
                                {s.spreadPts >= 0 ? '+' : ''}
                                {s.spreadPts.toFixed(dec)} pts
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1">
                            <div className="font-mono text-[9px] font-semibold uppercase text-[#4EDEA3]/80">
                              Buy Avg {s.buyQty > 0 ? `(${s.buyQty})` : ''}
                            </div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-[#4EDEA3]">
                              {s.buyAvg > 0 ? `₹${s.buyAvg.toFixed(dec)}` : '—'}
                            </div>
                          </div>
                          <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1">
                            <div className="font-mono text-[9px] font-semibold uppercase text-[#EF4444]/80">
                              Sell Avg {s.sellQty > 0 ? `(${s.sellQty})` : ''}
                            </div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-[#EF4444]">
                              {s.sellAvg > 0 ? `₹${s.sellAvg.toFixed(dec)}` : '—'}
                            </div>
                          </div>
                        </div>
                      </article>
                    )
                  })
                ) : (
                  <div className="py-10 text-center text-xs text-[#86948A]">No trades today</div>
                )
              ) : tradesView === 'summary' ? (
                tradeSummaryRows.length > 0 ? (
                  tradeSummaryRows.map((r) => {
                    const dec = priceDecimals(r.exchange)
                    const parsed = parseContractLabel(r.symbol)
                    const isUp = r.totalPnl >= 0
                    const isOpen = r.netQty !== 0
                    const spreadPts = r.buyAvg > 0 && r.sellAvg > 0 ? r.sellAvg - r.buyAvg : null

                    return (
                      <article
                        key={`${r.exchange}:${r.symbol}:${r.product}`}
                        className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <ContractTypeIcon kind={parsed.kind} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-mono text-xs font-bold text-[#DFE2EB]">
                                  {parsed.display}
                                </span>
                                <span
                                  className={`rounded px-1 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                                    isOpen
                                      ? 'bg-[#003824]/70 text-[#4EDEA3]'
                                      : 'bg-[#262A31] text-[#86948A]'
                                  }`}
                                >
                                  {isOpen
                                    ? `OPEN ${r.netQty > 0 ? `+${r.netQty}` : r.netQty}`
                                    : 'CLOSED'}
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-[#86948A]">
                                {parsed.subtitle ? `${parsed.subtitle} · ` : ''}
                                {r.product}
                              </div>
                            </div>
                          </div>

                          <div className="text-right">
                            <div
                              className={`font-mono text-xs font-bold tabular-nums ${
                                isUp ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                              }`}
                            >
                              {formatInrSigned(r.totalPnl)}
                            </div>
                            {spreadPts !== null && (
                              <div
                                className={`font-mono text-[10px] tabular-nums ${
                                  spreadPts >= 0 ? 'text-[#4EDEA3]/80' : 'text-[#FFB4AB]/80'
                                }`}
                              >
                                {spreadPts >= 0 ? '+' : ''}
                                {spreadPts.toFixed(dec)} pts
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1">
                            <div className="font-mono text-[9px] font-semibold uppercase text-[#4EDEA3]/80">
                              Buy Avg {r.buyQty > 0 ? `(${r.buyQty})` : ''}
                            </div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-[#4EDEA3]">
                              {r.buyAvg > 0 ? `₹${r.buyAvg.toFixed(dec)}` : '—'}
                            </div>
                          </div>
                          <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1">
                            <div className="font-mono text-[9px] font-semibold uppercase text-[#EF4444]/80">
                              Sell Avg {r.sellQty > 0 ? `(${r.sellQty})` : ''}
                            </div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-[#EF4444]">
                              {r.sellAvg > 0 ? `₹${r.sellAvg.toFixed(dec)}` : '—'}
                            </div>
                          </div>
                        </div>
                      </article>
                    )
                  })
                ) : (
                  <div className="py-10 text-center text-xs text-[#86948A]">No trades today</div>
                )
              ) : sortedFills.length > 0 ? (
                sortedFills.map((t) => {
                  const parsed = parseContractLabel(t.symbol)
                  const isBuy = (t.action || '').toUpperCase() === 'BUY'
                  const timeStr = formatShortTime(t.timestamp)
                  return (
                    <article
                      key={`${t.orderid}-${t.timestamp ?? ''}`}
                      className="space-y-1 rounded-md border border-[#2D3137] bg-[#10141A] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <ContractTypeIcon kind={parsed.kind} />
                          <span
                            className={`rounded px-1 py-0.5 font-mono text-[10px] font-bold ${
                              isBuy
                                ? 'bg-[#003824]/70 text-[#4EDEA3]'
                                : 'bg-[#410002]/80 text-[#EF4444]'
                            }`}
                          >
                            {t.action}
                          </span>
                          <span className="truncate font-mono text-xs font-semibold text-[#DFE2EB]">
                            {parsed.display}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-[#86948A]">
                            · {t.quantity}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#DFE2EB] tabular-nums">
                          ₹{Number(t.average_price || 0).toFixed(priceDecimals(t.exchange))}
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10px] text-[#86948A]">
                        <span>{parsed.subtitle}</span>
                        <span>
                          {timeStr ? `${timeStr} · ` : ''}#{t.orderid}
                        </span>
                      </div>
                    </article>
                  )
                })
              ) : (
                <div className="py-10 text-center text-xs text-[#86948A]">No fills today</div>
              )}
            </>
          )}

          {/* CAPITAL & CHARGES TAB */}
          {tab === 'capital' && (
            <div className="space-y-3">
              {/* Section 1: Capital Used vs Left */}
              <section className="space-y-2.5 rounded-md border border-[#2D3137] bg-[#1C2026] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Wallet className="h-3.5 w-3.5 text-[#4EDEA3]" />
                    <span className="font-mono text-xs font-bold text-[#DFE2EB]">
                      Capital Overview
                    </span>
                    <span className="rounded bg-[#262A31] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#9CA3AF]">
                      {appMode === 'analyze' ? 'SANDBOX' : brokerBadge}
                    </span>
                  </div>
                  {onRefreshFunds && (
                    <button
                      type="button"
                      onClick={onRefreshFunds}
                      disabled={fundsLoading}
                      title="Refresh live margin balance"
                      className="inline-flex h-6 items-center gap-1 rounded border border-[#2D3137] bg-[#10141A] px-2 font-mono text-[10px] text-[#86948A] hover:border-[#4EDEA3]/50 hover:text-[#DFE2EB] disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${fundsLoading ? 'animate-spin text-[#4EDEA3]' : ''}`}
                      />
                      Refresh
                    </button>
                  )}
                </div>

                {funds ? (
                  <>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                        <div className="font-mono text-[9px] uppercase text-[#86948A]">
                          {funds.openingCapital && funds.openingCapital > 0 ? 'Opening' : 'Total'}
                        </div>
                        <div className="font-mono text-xs font-bold tabular-nums text-[#DFE2EB]">
                          {formatInr(baseTotal, 0)}
                        </div>
                      </div>
                      <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                        <div className="font-mono text-[9px] uppercase text-[#FFB95F]">
                          Used ({usedPct.toFixed(0)}%)
                        </div>
                        <div className="font-mono text-xs font-bold tabular-nums text-[#FFB95F]">
                          {formatInr(usedCapital, 0)}
                        </div>
                      </div>
                      <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                        <div className="font-mono text-[9px] uppercase text-[#4EDEA3]">
                          Left (Free)
                        </div>
                        <div
                          className={`font-mono text-xs font-bold tabular-nums ${
                            availCash > 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                          }`}
                        >
                          {formatInr(availCash, 0)}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#10141A]">
                        <div
                          className={`h-full transition-all ${
                            usedPct >= 85
                              ? 'bg-[#EF4444]'
                              : usedPct >= 55
                                ? 'bg-[#FFB95F]'
                                : 'bg-[#4EDEA3]'
                          }`}
                          style={{ width: `${usedPct}%` }}
                        />
                      </div>
                      {collateral > 0 && (
                        <div className="flex items-center justify-between font-mono text-[10px] text-[#86948A]">
                          <span>Pledged Collateral</span>
                          <span className="tabular-nums text-[#DFE2EB]">
                            {formatInr(collateral, 0)}
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="rounded border border-[#2D3137]/70 bg-[#10141A] px-3 py-2 text-center font-mono text-[11px] text-[#86948A]">
                    {fundsLoading ? 'Loading broker funds...' : 'Tap Refresh to load broker margin'}
                  </div>
                )}
              </section>

              {/* Section 2: How Much Can I Buy? */}
              {capitalBuyLegs && capitalBuyLegs.length > 0 && (
                <section className="space-y-2 rounded-md border border-[#2D3137] bg-[#1C2026] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-[#DFE2EB]">
                      Buying Power (How Much Can I Buy)
                    </span>
                    <span className="font-mono text-[10px] text-[#86948A]">From free cash</span>
                  </div>
                  <div className="space-y-1.5">
                    {capitalBuyLegs.map((leg) => {
                      const aff =
                        funds && leg.ltp != null && leg.ltp > 0
                          ? computeMaxAffordable({
                              availableCash: availCash,
                              ltp: leg.ltp,
                              lotsize: leg.lotsize,
                              selectedUnits: leg.selectedUnits,
                              isEquity: leg.isEquity,
                            })
                          : null
                      const sideColor =
                        leg.side === 'CE'
                          ? 'text-[#4EDEA3]'
                          : leg.side === 'PE'
                            ? 'text-[#FFB4AB]'
                            : 'text-[#DFE2EB]'

                      return (
                        <div
                          key={`${leg.exchange}:${leg.symbol}:${leg.side}`}
                          className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-mono text-xs font-bold ${sideColor}`}>
                              {leg.label}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-[#86948A]">
                              LTP {leg.ltp != null && leg.ltp > 0 ? `₹${leg.ltp.toFixed(2)}` : '—'}
                            </span>
                          </div>
                          {leg.isFutures ? (
                            <div className="mt-1 font-mono text-[10px] text-[#86948A]">
                              Futures require SPAN + exposure margin (1 lot qty: {leg.lotsize})
                            </div>
                          ) : aff ? (
                            <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px]">
                              <div>
                                <span className="text-[#86948A]">Max: </span>
                                <span className="font-bold text-[#4EDEA3] tabular-nums">
                                  {leg.isEquity
                                    ? `${aff.maxQty} shares`
                                    : `${aff.maxUnits}L (${aff.maxQty} qty)`}
                                </span>
                              </div>
                              <div className="text-right tabular-nums">
                                <span className="text-[#86948A]">
                                  1{leg.isEquity ? 'sh' : 'L'}={formatInr(aff.costPerUnit, 0)} ·{' '}
                                </span>
                                <span
                                  className={
                                    aff.fitsSelected ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                                  }
                                >
                                  {leg.selectedUnits}
                                  {leg.isEquity ? 'sh' : 'L'}{' '}
                                  {aff.fitsSelected
                                    ? 'fits'
                                    : `short ${formatInr(aff.shortfall, 0)}`}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="mt-1 font-mono text-[10px] text-[#86948A]">
                              Waiting for live price &amp; margin…
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {/* Section 3: Profit, Brokerage & Statutory Charges */}
              <section className="space-y-2.5 rounded-md border border-[#2D3137] bg-[#1C2026] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[#DFE2EB]">
                    Profit &amp; Charges
                  </span>
                  <div className="inline-flex items-center gap-1 rounded border border-[#2D3137] bg-[#10141A] p-0.5 font-mono text-[10px]">
                    <span className="px-1 text-[#86948A]">Brok/Order:</span>
                    <button
                      type="button"
                      onClick={() => handleBrokerageChange(0)}
                      aria-pressed={brokerageRate === 0}
                      className={`rounded px-1.5 py-0.5 font-semibold transition-colors ${
                        brokerageRate === 0
                          ? 'bg-[#3C4A42] text-[#4EDEA3]'
                          : 'text-[#86948A] hover:text-[#DFE2EB]'
                      }`}
                    >
                      ₹0
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBrokerageChange(20)}
                      aria-pressed={brokerageRate === 20}
                      className={`rounded px-1.5 py-0.5 font-semibold transition-colors ${
                        brokerageRate === 20
                          ? 'bg-[#3C4A42] text-[#4EDEA3]'
                          : 'text-[#86948A] hover:text-[#DFE2EB]'
                      }`}
                    >
                      ₹20
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                    <div className="font-mono text-[9px] uppercase text-[#86948A]">Gross MTM</div>
                    <div
                      className={`font-mono text-xs font-bold tabular-nums ${
                        mtm >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                      }`}
                    >
                      {formatInrSigned(mtm)}
                    </div>
                  </div>
                  <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                    <div className="font-mono text-[9px] uppercase text-[#FFB95F]">
                      Charges ({charges.executedOrders})
                    </div>
                    <div className="font-mono text-xs font-bold tabular-nums text-[#FFB95F]">
                      −{formatInr(charges.totalCharges)}
                    </div>
                  </div>
                  <div className="rounded border border-[#2D3137]/80 bg-[#10141A] px-2 py-1.5">
                    <div className="font-mono text-[9px] uppercase text-[#86948A]">
                      Net Profit
                    </div>
                    <div
                      className={`font-mono text-xs font-bold tabular-nums ${
                        netProfitAfterCharges >= 0 ? 'text-[#4EDEA3]' : 'text-[#EF4444]'
                      }`}
                    >
                      {formatInrSigned(netProfitAfterCharges)}
                    </div>
                  </div>
                </div>

                <div className="space-y-1 rounded border border-[#2D3137]/70 bg-[#10141A] px-2.5 py-2 font-mono text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#86948A]">
                      Brokerage ({charges.executedOrders} orders × ₹{brokerageRate})
                    </span>
                    <span className="tabular-nums text-[#DFE2EB]">
                      {formatInr(charges.brokerage)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#86948A]">STT (Sell leg)</span>
                    <span className="tabular-nums text-[#DFE2EB]">{formatInr(charges.stt)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#86948A]">Exchange Txn + SEBI</span>
                    <span className="tabular-nums text-[#DFE2EB]">
                      {formatInr(charges.exchangeAndSebi)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#86948A]">Stamp Duty (Buy leg)</span>
                    <span className="tabular-nums text-[#DFE2EB]">
                      {formatInr(charges.stampDuty)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#86948A]">GST (18%)</span>
                    <span className="tabular-nums text-[#DFE2EB]">{formatInr(charges.gst)}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-[#2D3137] pt-1 text-[10px] text-[#86948A]">
                    <span>Turnover: {formatInr(charges.totalTurnover, 0)}</span>
                    <span>Est. statutory rates</span>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
