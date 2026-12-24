import { buildTradeSessions, computeSessionScorecard, sortTradesByTimeAsc } from './scalpingBooks'
import type { ScalpingPositionRow } from '@/types/scalping'
import type { Trade } from '@/types/trading'

export function sessionReview(trades: Trade[], positions: ScalpingPositionRow[]) {
  const closed = buildTradeSessions(trades, positions)
    .filter((t) => !t.isOpen)
    .sort((a, b) => a.sortMs - b.sortMs || a.tradeIndex - b.tradeIndex)
  const stats = computeSessionScorecard(closed)
  const curve = [0]
  let peak = 0,
    drawdown = 0
  for (const t of closed) {
    const total = curve[curve.length - 1] + t.totalPnl
    curve.push(total)
    peak = Math.max(peak, total)
    drawdown = Math.max(drawdown, peak - total)
  }
  return { closed, stats, curve, drawdown }
}

// Broker-supplied fields must remain text even when opened in a spreadsheet.
function cell(value: unknown) {
  const raw = String(value ?? '')
  const text = typeof value === 'string' && /^\s*[=+@-]/.test(raw) ? `'${raw}` : raw
  return `"${text.replaceAll('"', '""')}"`
}
export function fillsCsv(fills: Trade[]) {
  const rows = sortTradesByTimeAsc(fills).map((t) =>
    [t.timestamp, t.orderid, t.exchange, t.symbol, t.product, t.action, t.quantity, t.average_price]
      .map(cell)
      .join(',')
  )
  return ['Time,Order ID,Exchange,Contract,Product,Side,Quantity,Price', ...rows].join('\r\n')
}
