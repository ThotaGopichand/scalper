/**
 * Pure sorting and round-trip trade reconstruction helpers for the Scalping
 * Positions & Books drawer (Orders time sort + per-trade round-trip splitting).
 */
import type { ScalpingPositionRow } from '@/types/scalping'

export interface BookOrderLike {
  orderid: string
  symbol: string
  action: string
  quantity: number
  pricetype: string
  order_status: string
  timestamp?: string
  price?: number
}

export interface BookTradeLike {
  orderid: string
  symbol: string
  action: string
  quantity: number
  average_price?: number
  exchange?: string
  product?: string
  timestamp?: string
}

export interface TradeSessionRow {
  id: string
  tradeIndex: number
  symbol: string
  exchange: string
  product: string
  side: 'BUY' | 'SELL'
  isOpen: boolean
  netQty: number
  buyQty: number
  buyAvg: number
  sellQty: number
  sellAvg: number
  totalPnl: number
  spreadPts: number | null
  ltp: number
  startTimestamp?: string
  endTimestamp?: string
  sortMs: number
  fillsCount: number
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
}

// Broker timestamps without a zone represent exchange time, regardless of the browser's zone.
const IST_OFFSET = 330 * 60_000
const exchangeDay = (ms: number) => Math.floor((ms + IST_OFFSET) / 86_400_000)

export function isTodayTs(ts?: string, now = Date.now()): boolean {
  const ms = parseBookTimestampMs(ts)
  // Some brokers return today's book with no timestamps.
  return !ms || exchangeDay(ms) === exchangeDay(now)
}

/**
 * Parse timestamps emitted by OpenAlgo, Kotak, and Sandbox into epoch ms.
 * Supports ISO (`YYYY-MM-DD HH:MM:SS[.ffffff]`), `DD-MMM-YYYY HH:MM:SS`,
 * `DD/MM/YYYY HH:MM:SS`, and bare `HH:MM:SS`. Returns 0 when unparseable.
 */
export function parseBookTimestampMs(ts?: string): number {
  if (!ts) return 0
  const s = ts.trim()
  if (!s) return 0

  // 1. YYYY-MM-DD[T ]HH:MM:SS(.fractional)?
  const iso = s.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/
  )
  if (iso) {
    const [, y, m, d, hh = '0', mm = '0', ss = '0', frac = '0'] = iso
    const msPart = Number(frac.slice(0, 3).padEnd(3, '0'))
    return Date.UTC(+y, +m - 1, +d, +hh, +mm, +ss, msPart) - IST_OFFSET
  }

  // 2. DD-MMM-YYYY HH:MM:SS (e.g. 15-Dec-2026 10:05:12)
  const dmony = s.match(
    /^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  )
  if (dmony) {
    const [, dd, monStr, yyyy, hh = '0', mm = '0', ss = '0'] = dmony
    const mon = MONTHS[monStr.toLowerCase()]
    if (mon !== undefined) {
      return Date.UTC(+yyyy, mon, +dd, +hh, +mm, +ss) - IST_OFFSET
    }
  }

  // 3. DD/MM/YYYY HH:MM:SS or DD-MM-YYYY HH:MM:SS
  const dmy = s.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  )
  if (dmy) {
    const [, dd, mm, yyyy, hh = '0', mmTime = '0', ss = '0'] = dmy
    return Date.UTC(+yyyy, +mm - 1, +dd, +hh, +mmTime, +ss) - IST_OFFSET
  }

  // 4. Time-only HH:MM:SS(.ms)?
  const hms = s.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?$/)
  if (hms) {
    const [, hh, mm, ss, frac = '0'] = hms
    const msPart = Number(frac.slice(0, 3).padEnd(3, '0'))
    const midnight = exchangeDay(Date.now()) * 86_400_000 - IST_OFFSET
    return midnight + (+hh * 3600 + +mm * 60 + +ss) * 1000 + msPart
  }

  const parsed = Date.parse(s)
  return Number.isFinite(parsed) ? parsed : 0
}

function compareOrderId(a: string, b: string): number {
  const na = Number(a)
  const nb = Number(b)
  if (Number.isFinite(na) && Number.isFinite(nb) && a !== '' && b !== '' && na !== nb) {
    return na - nb
  }
  return a.localeCompare(b)
}

export function sortOrdersByTimeDesc<T extends { timestamp?: string; orderid: string }>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) => {
    const diff = parseBookTimestampMs(b.timestamp) - parseBookTimestampMs(a.timestamp)
    if (diff !== 0) return diff
    return compareOrderId(b.orderid || '', a.orderid || '')
  })
}

export function sortTradesByTimeAsc<T extends { timestamp?: string; orderid: string }>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) => {
    const diff = parseBookTimestampMs(a.timestamp) - parseBookTimestampMs(b.timestamp)
    if (diff !== 0) return diff
    return compareOrderId(a.orderid || '', b.orderid || '')
  })
}

/**
 * Reconstruct individual round-trip trades (entry -> scale -> flat = 1 trade)
 * from today's execution fills so taking 3 trades on the same option strike
 * renders 3 separate trades instead of one combined daily average.
 */
export function buildTradeSessions(
  trades: readonly BookTradeLike[],
  positionRows: readonly ScalpingPositionRow[]
): TradeSessionRow[] {
  const posByExact = new Map<string, ScalpingPositionRow>()
  const posBySym = new Map<string, ScalpingPositionRow>()
  for (const r of positionRows) {
    const ex = (r.exchange || '').toUpperCase()
    const pr = (r.product || '').toUpperCase()
    posByExact.set(`${ex}:${r.symbol}:${pr}`, r)
    if (!posBySym.has(`${ex}:${r.symbol}`) || r.netQty !== 0) {
      posBySym.set(`${ex}:${r.symbol}`, r)
    }
  }

  const groups = new Map<string, BookTradeLike[]>()
  for (const t of trades) {
    const ex = (t.exchange || '').toUpperCase()
    const pr = (t.product || '').toUpperCase()
    let fallbackPos = posBySym.get(`${ex}:${t.symbol}`)
    if (!fallbackPos && !ex) {
      for (const r of positionRows) {
        if (r.symbol === t.symbol && (!pr || (r.product || '').toUpperCase() === pr)) {
          fallbackPos = r
          break
        }
      }
    }
    const resolvedEx = ex || (fallbackPos?.exchange || '').toUpperCase()
    const resolvedPr = pr || (fallbackPos?.product || '').toUpperCase()
    const key = `${resolvedEx}:${t.symbol}:${resolvedPr}`
    const bucket = groups.get(key)
    if (bucket) bucket.push(t)
    else groups.set(key, [t])
  }

  const sessions: TradeSessionRow[] = []
  const openKeysWithSession = new Set<string>()

  for (const [key, rawFills] of groups) {
    const [exchange, symbol, product] = key.split(':')
    const fills = sortTradesByTimeAsc(rawFills)
    const posRow = posByExact.get(key) ?? posBySym.get(`${exchange}:${symbol}`)

    interface Accum {
      side: 'BUY' | 'SELL'
      netQty: number
      buyQty: number
      buyVal: number
      sellQty: number
      sellVal: number
      startTs?: string
      endTs?: string
      fillsCount: number
    }

    let cur: Accum | null = null
    let tradeIdx = 0

    const finalize = (acc: Accum, isOpen: boolean) => {
      tradeIdx += 1
      const buyAvg = acc.buyQty > 0 ? acc.buyVal / acc.buyQty : 0
      const sellAvg = acc.sellQty > 0 ? acc.sellVal / acc.sellQty : 0
      const ltp = posRow?.ltp ?? 0
      let totalPnl = acc.sellVal - acc.buyVal
      if (isOpen && acc.netQty !== 0) {
        if (ltp > 0) {
          totalPnl += acc.netQty * ltp
        } else if (posRow && posRow.netQty === acc.netQty) {
          totalPnl += posRow.netQty * posRow.avgPrice + posRow.unrealizedPnl
        }
      }
      const spreadPts =
        buyAvg > 0 && sellAvg > 0
          ? sellAvg - buyAvg
          : isOpen && ltp > 0 && (acc.side === 'BUY' ? buyAvg > 0 : sellAvg > 0)
            ? acc.side === 'BUY'
              ? ltp - buyAvg
              : sellAvg - ltp
            : null

      const endMs = parseBookTimestampMs(acc.endTs)
      sessions.push({
        id: `${key}#${tradeIdx}`,
        tradeIndex: tradeIdx,
        symbol,
        exchange: exchange || posRow?.exchange || '',
        product: product || posRow?.product || '',
        side: acc.side,
        isOpen,
        netQty: acc.netQty,
        buyQty: acc.buyQty,
        buyAvg,
        sellQty: acc.sellQty,
        sellAvg,
        totalPnl,
        spreadPts,
        ltp,
        startTimestamp: acc.startTs,
        endTimestamp: acc.endTs,
        sortMs: endMs,
        fillsCount: acc.fillsCount,
      })
    }

    for (const f of fills) {
      const qty = Math.abs(Number(f.quantity) || 0)
      if (qty <= 0) continue
      const price = Number(f.average_price) || 0
      const action = (f.action || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY'
      if (!cur) {
        cur = {
          side: action,
          netQty: 0,
          buyQty: 0,
          buyVal: 0,
          sellQty: 0,
          sellVal: 0,
          startTs: f.timestamp,
          endTs: f.timestamp,
          fillsCount: 0,
        }
      }
      const signed = action === 'SELL' ? -qty : qty
      // Split across zero if a single fill flips netQty from + to - (or - to +)
      if (
        cur.netQty !== 0 &&
        ((cur.netQty > 0 && signed < 0 && qty > cur.netQty) ||
          (cur.netQty < 0 && signed > 0 && qty > Math.abs(cur.netQty)))
      ) {
        const closeQty = Math.abs(cur.netQty)
        const remQty = qty - closeQty
        if (action === 'BUY') {
          cur.buyQty += closeQty
          cur.buyVal += closeQty * price
        } else {
          cur.sellQty += closeQty
          cur.sellVal += closeQty * price
        }
        cur.netQty = 0
        cur.endTs = f.timestamp
        cur.fillsCount += 1
        finalize(cur, false)
        cur = {
          side: action,
          netQty: action === 'BUY' ? remQty : -remQty,
          buyQty: action === 'BUY' ? remQty : 0,
          buyVal: action === 'BUY' ? remQty * price : 0,
          sellQty: action === 'SELL' ? remQty : 0,
          sellVal: action === 'SELL' ? remQty * price : 0,
          startTs: f.timestamp,
          endTs: f.timestamp,
          fillsCount: 1,
        }
        continue
      }

      if (action === 'BUY') {
        cur.buyQty += qty
        cur.buyVal += qty * price
        cur.netQty += qty
      } else {
        cur.sellQty += qty
        cur.sellVal += qty * price
        cur.netQty -= qty
      }
      cur.endTs = f.timestamp
      cur.fillsCount += 1

      if (cur.netQty === 0) {
        finalize(cur, false)
        cur = null
      }
    }

    if (cur) {
      finalize(cur, true)
      openKeysWithSession.add(key)
    }
  }

  // Carryforward / external positions with netQty != 0 that had no fills today
  for (const r of positionRows) {
    if (r.netQty === 0) continue
    const key = `${(r.exchange || '').toUpperCase()}:${r.symbol}:${(r.product || '').toUpperCase()}`
    if (openKeysWithSession.has(key)) continue
    const hasSameSym = sessions.some(
      (s) =>
        s.isOpen &&
        s.symbol === r.symbol &&
        s.exchange.toUpperCase() === (r.exchange || '').toUpperCase() &&
        s.product.toUpperCase() === (r.product || '').toUpperCase()
    )
    if (hasSameSym) continue
    const spreadPts =
      r.avgPrice > 0 && r.ltp > 0 ? (r.netQty > 0 ? r.ltp - r.avgPrice : r.avgPrice - r.ltp) : null
    sessions.push({
      id: `${key}#open`,
      tradeIndex: 1,
      symbol: r.symbol,
      exchange: r.exchange,
      product: r.product,
      side: r.netQty > 0 ? 'BUY' : 'SELL',
      isOpen: true,
      netQty: r.netQty,
      buyQty: r.buyQty,
      buyAvg: r.buyAvg,
      sellQty: r.sellQty,
      sellAvg: r.sellAvg,
      totalPnl: r.totalPnl,
      spreadPts,
      ltp: r.ltp,
      sortMs: Date.now(),
      fillsCount: 0,
    })
  }

  return sessions.sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1
    if (b.sortMs !== a.sortMs) return b.sortMs - a.sortMs
    return b.tradeIndex - a.tradeIndex
  })
}

export interface SessionScorecard {
  closedCount: number
  wins: number
  losses: number
  winRatePct: number
  netPnl: number
  bestTradePnl: number
  worstTradePnl: number
}

export function computeSessionScorecard(sessions: readonly TradeSessionRow[]): SessionScorecard {
  const closed = sessions.filter((s) => !s.isOpen)
  if (closed.length === 0) {
    return {
      closedCount: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netPnl: 0,
      bestTradePnl: 0,
      worstTradePnl: 0,
    }
  }
  let wins = 0
  let losses = 0
  let netPnl = 0
  let bestTradePnl = closed[0].totalPnl
  let worstTradePnl = closed[0].totalPnl
  for (const s of closed) {
    if (s.totalPnl > 0) wins += 1
    else if (s.totalPnl < 0) losses += 1
    netPnl += s.totalPnl
    if (s.totalPnl > bestTradePnl) bestTradePnl = s.totalPnl
    if (s.totalPnl < worstTradePnl) worstTradePnl = s.totalPnl
  }
  const winRatePct = Math.round((wins / closed.length) * 100)
  return {
    closedCount: closed.length,
    wins,
    losses,
    winRatePct,
    netPnl,
    bestTradePnl,
    worstTradePnl,
  }
}

export function halfLabel(qty: number, lot: number) {
  const lots = Math.floor(Math.abs(qty) / lot)
  return `Exit ${Math.floor(lots / 2)} of ${lots} lots`
}
