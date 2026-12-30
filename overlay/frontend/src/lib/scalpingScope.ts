export const KNOWN_SCALPING_EXCHANGES = ['NSE', 'BSE', 'NFO', 'BFO', 'MCX', 'CDS'] as const

const KNOWN_SCALPING_EXCHANGE_SET = new Set<string>(KNOWN_SCALPING_EXCHANGES)

export interface ScalpingScopeIdentity {
  symbol?: string | null
  exchange?: string | null
  product?: string | null
}

export function normalizeScalpingScopePart(value?: string | null): string {
  if (value == null) return ''
  return String(value).trim().toUpperCase()
}

export function isKnownScalpingExchange(value?: string | null): boolean {
  return KNOWN_SCALPING_EXCHANGE_SET.has(normalizeScalpingScopePart(value))
}

export function scalpingScopeKey(
  symbol: string,
  exchange: string,
  product?: string | null
): string {
  return `${normalizeScalpingScopePart(exchange)}:${normalizeScalpingScopePart(symbol)}:${normalizeScalpingScopePart(product)}`
}

export function scalpingScopeKeyOf(row: ScalpingScopeIdentity): string | null {
  const symbol = normalizeScalpingScopePart(row.symbol)
  const exchange = normalizeScalpingScopePart(row.exchange)
  const product = normalizeScalpingScopePart(row.product)
  if (!symbol || !exchange || !product || !isKnownScalpingExchange(exchange)) return null
  return scalpingScopeKey(symbol, exchange, product)
}

export function isInScalpingScope(
  row: ScalpingScopeIdentity,
  trackedKeys: ReadonlySet<string>
): boolean {
  const key = scalpingScopeKeyOf(row)
  return key !== null && trackedKeys.has(key)
}

export interface ScalpingScopeKeySetResult {
  keys: Set<string>
  hasMalformedRow: boolean
  hasUnknownExchange: boolean
}

export function buildScalpingScopeKeySet(
  rows: readonly ScalpingScopeIdentity[]
): ScalpingScopeKeySetResult {
  const keys = new Set<string>()
  let hasMalformedRow = false
  let hasUnknownExchange = false

  if (!Array.isArray(rows)) {
    return { keys, hasMalformedRow: true, hasUnknownExchange }
  }

  for (const row of rows) {
    if (!row || typeof row !== 'object') {
      hasMalformedRow = true
      continue
    }
    const symbol = normalizeScalpingScopePart(row.symbol)
    const exchange = normalizeScalpingScopePart(row.exchange)
    const product = normalizeScalpingScopePart(row.product)
    if (!symbol || !exchange || !product) {
      hasMalformedRow = true
      continue
    }
    if (!isKnownScalpingExchange(exchange)) {
      hasUnknownExchange = true
      continue
    }
    keys.add(scalpingScopeKey(symbol, exchange, product))
  }

  return { keys, hasMalformedRow, hasUnknownExchange }
}

// Count the account book independently. An unmatched position is visible but
// must never become an exit target just because it shares the underlying.
export function accountPositions<T extends ScalpingScopeIdentity & { quantity: unknown }>(
  positions: readonly T[],
  tracked: ReadonlySet<string>,
  ready: boolean
) {
  let incomplete = !ready
  const outside: T[] = []
  let count = 0
  for (const p of positions) {
    const qty = p?.quantity
    if (
      (typeof qty !== 'number' && !(typeof qty === 'string' && qty.trim())) ||
      !Number.isFinite(Number(qty))
    ) {
      incomplete = true
      continue
    }
    if (Number(qty) === 0) continue
    count++
    if (!isInScalpingScope(p, tracked)) outside.push(p)
  }
  const label = incomplete ? '—' : String(count) + (outside.length ? '!' : '')
  return { outside, incomplete, label }
}
