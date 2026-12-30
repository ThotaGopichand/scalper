import { computeScalpingCharges, type BrokerageRate } from './scalpingCharges'
import { parseBookTimestampMs, type TradeSessionRow } from './scalpingBooks'
export const cash = (v?: number | null) =>
  v != null && Number.isFinite(v)
    ? '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })
    : '—'
export function estimate(
  symbol: string,
  qty: number,
  price: number,
  exit: number,
  rate: BrokerageRate
) {
  const fills = [price, exit].map((p, i) => ({
    symbol,
    exchange: 'NFO',
    quantity: qty,
    average_price: p,
    action: i ? 'SELL' : 'BUY',
    orderid: String(i),
  }))
  return computeScalpingCharges(fills, rate).totalCharges
}
export function breakEven(
  symbol: string,
  qty: number,
  price: number,
  rate: BrokerageRate,
  tick = 0.05
) {
  if (!symbol || !/(CE|PE)$/.test(symbol) || !(qty > 0 && price > 0 && tick > 0)) return
  let exit = price
  for (let i = 0; i < 8; i++)
    exit = Math.ceil((price + estimate(symbol, qty, price, exit, rate) / qty) / tick) * tick
  return Number(exit.toFixed(4))
}
export function pack(s: TradeSessionRow) {
  return {
    id: s.id,
    product: s.product,
    symbol: s.symbol,
    exchange: s.exchange,
    side: s.side,
    qty: s.buyQty,
    buy: s.buyAvg,
    sell: s.sellAvg,
    start: s.startTimestamp,
    end: s.endTimestamp,
    net: s.netPnl,
    gross: s.totalPnl,
    fees: s.charges?.totalCharges,
    open: s.isOpen,
  }
}
export type Round = ReturnType<typeof pack>
export function analyze(rows: Round[]) {
  const trades = rows
    .filter((r) => !r.open && Number.isFinite(r.net))
    .sort((a, b) => parseBookTimestampMs(a.end) - parseBookTimestampMs(b.end))
  let equity = 0,
    peak = 0,
    dd = 0,
    loss = 0,
    profit = 0,
    wins = 0,
    losses = 0,
    streak = 0,
    fees = 0
  const curve = [0],
    slices = new Map<string, { count: number; pnl: number }>()
  function add(k: string, v: number) {
    const prev = slices.get(k) ?? { count: 0, pnl: 0 }
    slices.set(k, { count: prev.count + 1, pnl: prev.pnl + v })
  }
  let date = '',
    previous = 0,
    ordinal = 0
  for (const t of trades) {
    const v = t.net!
    equity += v
    curve.push(equity)
    peak = Math.max(peak, equity)
    dd = Math.max(dd, peak - equity)
    fees += t.fees ?? 0
    if (v > 0) {
      profit += v
      wins++
    }
    if (v < 0) {
      loss -= v
      losses++
    }
    streak = v < 0 ? streak + 1 : 0
    add(t.symbol.endsWith('CE') ? 'Calls' : t.symbol.endsWith('PE') ? 'Puts' : 'Other', v)
    const ms = parseBookTimestampMs(t.start)
    if (ms) {
      let d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000)
      const today = d.toISOString().slice(0, 10)
      if (today !== date) {
        ordinal = 0
        previous = 0
        date = today
      }
      ordinal++
      add(ordinal < 4 ? 'Trades 1–3' : ordinal < 7 ? 'Trades 4–6' : 'Trade 7 onward', v)
      if (previous >= 2) add('After two or more losses', v)
      previous = v < 0 ? previous + 1 : 0
      const exp = t.symbol.match(/^NIFTY(\d{2})([A-Z]{3})(\d{2})\d+(?:CE|PE)$/)
      if (exp) {
        const month = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(exp[2]) / 3
        add(
          Number(exp[1]) === d.getUTCDate() &&
            month === d.getUTCMonth() &&
            Number(exp[3]) + 2000 === d.getUTCFullYear()
            ? 'Expiry day'
            : 'Before expiry',
          v
        )
      }
      add(d.getUTCHours() + ':00 IST', v)
      add(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()], v)
    }
  }
  return {
    gross: trades.every((t) => Number.isFinite(t.gross))
      ? trades.reduce((sum, t) => sum + t.gross, 0)
      : null,
    count: trades.length,
    equity,
    curve,
    dd,
    peak,
    fees,
    wins,
    losses,
    streak,
    slices: [...slices],
    factor: loss ? profit / loss : null,
    expectancy: trades.length ? equity / trades.length : null,
    avgWin: wins ? profit / wins : null,
    avgLoss: losses ? -loss / losses : null,
  }
}
export type Limits = {
  cooldown: number
  from: string
  until: string
  trades: number
  loss: number
  drawdown: number
  streak: number
  lots: number
  capital: number
  locked: boolean
}
export const defaultLimits: Limits = {
  cooldown: 0,
  from: '',
  until: '',
  trades: 0,
  loss: 0,
  drawdown: 0,
  streak: 0,
  lots: 0,
  capital: 0,
  locked: false,
}
export function guard(
  l: Limits,
  count: number,
  pnl: number | null,
  peak: number,
  streak: number,
  lots: number,
  capital: number | null
) {
  if (l.locked) return 'Manual entry lock'
  if (l.trades && count >= l.trades) return 'Session trade limit'
  if (l.lots && lots > l.lots) return 'Lot limit'
  if (l.capital && (capital == null || capital > l.capital))
    return capital == null ? 'Premium unavailable' : 'Order capital limit'
  if (l.streak && streak >= l.streak) return 'Loss streak limit'
  if ((l.loss || l.drawdown) && pnl == null) return 'Net P&L unavailable'
  if (l.loss && pnl != null && pnl <= -l.loss) return 'Daily net loss limit'
  if (l.drawdown && pnl != null && peak - pnl >= l.drawdown) return 'Peak drawdown limit'
  return ''
}

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number }
export function groupThree(rows: Bar[]) {
  const result: Bar[] = []
  for (const bar of [...rows].sort((a, b) => a.time - b.time)) {
    const time = Math.floor(bar.time / 180) * 180
    const prev = result[result.length - 1]
    if (prev?.time === time) {
      prev.close = bar.close
      prev.low = Math.min(prev.low, bar.low)
      prev.high = Math.max(prev.high, bar.high)
      prev.volume += bar.volume || 0
    } else result.push({ ...bar, volume: bar.volume || 0, time })
  }
  return result
}
