import { RefreshCw } from 'lucide-react'
import { tradingApi } from '@/api/trading'
import { useAuthStore } from '@/stores/authStore'
import { GuardButtons, type GuardActions } from './PositionDrawer'
import { lazy, Suspense, useRef, useEffect, useState } from 'react'
import { Shield, ChevronDown, X, ChartCandlestick } from 'lucide-react'
import type { OptionChainRow, ScalpingPositionRow } from '@/types/scalping'
import type { TickView } from '@/lib/scalpingTick'
import { useOIProfile } from '@/hooks/useOIProfile'
import './focus.css'

const price = (n?: number | null) => (n && n > 0 && Number.isFinite(n) ? n.toFixed(2) : '—')
export function TicketCost({
  qty,
  symbol,
  exchange,
  side,
}: {
  qty: number
  symbol?: string
  exchange?: string
  side: string
}) {
  const apiKey = useAuthStore((s) => s.apiKey)
  const [quote, setQuote] = useState<number | 'loading' | 'retry'>('loading')
  const [revision, refresh] = useState(0)
  const disabled = !symbol || !exchange || !apiKey || qty <= 0
  useEffect(() => {
    if (disabled || !apiKey || !symbol || !exchange) return
    let current = true
    setQuote('loading')
    // Coalesce rapid strike changes. Lot edits reuse the selected premium.
    const timer = setTimeout(
      async () => {
        try {
          const response = await tradingApi.getQuotes(apiKey, symbol, exchange)
          const ltp = Number(response.data?.ltp)
          if (current)
            setQuote(
              response.status === 'success' && Number.isFinite(ltp) && ltp > 0 ? ltp : 'retry'
            )
        } catch {
          if (current) setQuote('retry')
        }
      },
      revision ? 0 : 120
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [apiKey, symbol, exchange, disabled, revision])
  return (
    <button
      type="button"
      className="tap-cost"
      aria-label={'Refresh ' + side + ' cost'}
      disabled={disabled || quote === 'loading'}
      onClick={() => refresh((n) => n + 1)}
    >
      <RefreshCw size={11} aria-hidden className={quote === 'loading' ? 'animate-spin' : ''} />
      <span aria-live="polite">
        {disabled
          ? '—'
          : quote === 'loading'
            ? 'Updating…'
            : quote === 'retry'
              ? 'Retry cost'
              : 'Est. ₹' + (qty * quote).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
      </span>
    </button>
  )
}

export function OpenPnl({
  rows,
  compact = false,
}: {
  rows: ScalpingPositionRow[]
  compact?: boolean
}) {
  if (!rows.length) return null
  const valid = rows.every((r) => r.ltp > 0 && r.avgPrice > 0 && Number.isFinite(r.unrealizedPnl))
  const value = rows.reduce((sum, r) => sum + r.unrealizedPnl, 0)
  const full = valid
    ? value.toLocaleString('en-IN', {
        style: 'currency',
        currency: 'INR',
        signDisplay: 'exceptZero',
      })
    : '—'
  const short = valid
    ? value.toLocaleString('en-IN', {
        signDisplay: 'exceptZero',
        maximumFractionDigits: Math.abs(value) < 1 ? 2 : 0,
        ...(Math.abs(value) >= 10000
          ? { notation: 'compact' as const, maximumFractionDigits: 1 }
          : {}),
      })
    : '—'
  return (
    <strong
      className="open-pnl"
      title={'Open P&L before fees: ' + full}
      style={{ color: !valid || value === 0 ? '#c1ccda' : value < 0 ? '#ff989c' : '#73e4c1' }}
    >
      {compact ? short : 'Open P&L ' + full}
    </strong>
  )
}

type PositionCharts = {
  exchange: string
  interval: string
  chain: OptionChainRow[]
  choose: (side: 'CE' | 'PE', strike: string) => void
}

// Match the full exchange + contract. A strike alone can point at another expiry.
export function positionContract(
  row: Pick<ScalpingPositionRow, 'exchange' | 'symbol'>,
  charts: Pick<PositionCharts, 'exchange' | 'chain'>
) {
  if (!row.symbol || row.exchange !== charts.exchange) return null
  for (const r of charts.chain) {
    if (r.ce?.symbol === row.symbol) return { side: 'CE' as const, strike: String(r.strike) }
    if (r.pe?.symbol === row.symbol) return { side: 'PE' as const, strike: String(r.strike) }
  }
  return null
}

const PreviewChart = lazy(() => import('./ScalpChart').then((m) => ({ default: m.ScalpChart })))
function PositionPreview({
  row,
  interval,
  close,
}: {
  row: ScalpingPositionRow
  interval: string
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="position-preview"
      data-desk-modal=""
      onCancel={close}
      aria-label={'Position chart ' + row.symbol}
    >
      <header>
        <div>
          <b>
            {row.symbol} · {row.exchange}
          </b>
          <small>Chart only · Trading selection unchanged</small>
        </div>
        <button type="button" aria-label="Close position chart" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <Suspense fallback={<div>Loading chart…</div>}>
        <PreviewChart
          symbol={row.symbol}
          exchange={row.exchange}
          interval={interval}
          title={row.symbol}
          showOhlc={false}
        />
      </Suspense>
    </dialog>
  )
}

export function TradeGuard({
  compact = false,
  charts,
  actions,
  rows,
  books,
  shield,
  enabled,
  count,
}: {
  compact?: boolean
  charts?: PositionCharts
  actions: GuardActions
  rows: ScalpingPositionRow[]
  books: () => void
  shield: () => void
  enabled: boolean
  count: number
}) {
  const [expanded, setExpanded] = useState(false)
  const [preview, inspect] = useState<ScalpingPositionRow | null>(null)
  function shortcut(r: ScalpingPositionRow, caption = false) {
    if (!charts) return null
    const match = positionContract(r, charts)
    const label = 'Show chart for ' + r.symbol + ' · ' + r.product
    return (
      <button
        type="button"
        className="position-chart-link"
        key={[r.exchange, r.symbol, r.product].join('/')}
        title={label}
        aria-label={label}
        onClick={() => {
          if (!match) {
            inspect(r)
            return
          }
          charts.choose(match.side, match.strike)
          if (compact) setExpanded(false)
        }}
      >
        <ChartCandlestick size={15} aria-hidden="true" />
        {caption && <span>{match ? match.strike + ' ' + match.side : r.symbol}</span>}
      </button>
    )
  }
  const row = rows[0]
  if (!row) return null
  return (
    <div className="focus-guard" data-compact={compact}>
      <div>
        <button
          aria-label={compact ? 'Quick position controls' : undefined}
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          <ChevronDown size={15} />
          {!compact && (rows.length === 1 ? row.symbol : rows.length + ' positions')}
        </button>
        {!compact && (
          <>
            {!expanded && charts && (
              <nav aria-label="Open position charts">
                {rows.map((r) => shortcut(r, rows.length > 1))}
              </nav>
            )}
            {rows.length === 1 && (
              <span>
                {row.netQty} × {price(row.avgPrice)}
              </span>
            )}
            <OpenPnl rows={rows} />
            <button disabled={!enabled} onClick={shield}>
              <Shield size={14} />
              Index SL/TP {count > 0 ? '· ' + count : ''}
            </button>
            <button onClick={books}>Manage</button>
          </>
        )}
      </div>
      {preview && charts && (
        <PositionPreview row={preview} interval={charts.interval} close={() => inspect(null)} />
      )}
      {expanded && (
        <section>
          {rows.map((r) => (
            <article key={[r.exchange, r.symbol, r.product].join('/')}>
              <b className="position-contract">
                {shortcut(r)}
                {r.symbol} · {r.product}
              </b>{' '}
              <span>
                {r.netQty} @ {price(r.avgPrice)} → {price(r.ltp)}
              </span>
              <span>
                Premium SL {price(r.sl)} · TP {price(r.target)}{' '}
                {r.trailingStep ? '· Trail ' + r.trailingStep : ''}
              </span>
              <OpenPnl rows={[r]} />
              <div>
                <GuardButtons r={r} {...actions} />
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  )
}

export function StrikeBook({
  chain,
  underlying,
  expiry,
  foExchange,
  atm,
  ce,
  pe,
  getTick,
  choose,
  close,
  mobile = false,
}: {
  chain: OptionChainRow[]
  underlying: string
  expiry: string
  foExchange: string
  atm?: number | null
  ce: string
  pe: string
  getTick: (s: string, e: string) => TickView | undefined
  choose: (side: 'CE' | 'PE', strike: string) => void
  close: () => void
  mobile?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { oiProfile } = useOIProfile({ underlying, expiry, foExchange, enabled: true })
  const oi = new Map(oiProfile?.strikes?.map((r) => [r.strike, r]))
  const [filter, set] = useState('')
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => el?.close()
  }, [])
  const ready = chain.length > 0
  useEffect(() => {
    if (ready && !filter)
      dialog.current?.querySelector('[data-atm=true]')?.scrollIntoView({ block: 'center' })
  }, [ready, filter, atm])
  const rows = chain.filter((r) => String(r.strike).includes(filter))
  return (
    <dialog
      ref={dialog}
      data-desk-modal=""
      className="strike-book"
      id={mobile ? 'mobile-option-chain' : undefined}
      aria-label="Option chain strike and LTP"
      onCancel={close}
    >
      <header>
        <div>
          <strong>
            {underlying} · {expiry}
          </strong>
          <small>Option chain · Select a premium to view its chart</small>
        </div>
        <button aria-label="Close chain" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="strike-find">
        <input
          type="search"
          inputMode="decimal"
          aria-label="Find strike"
          placeholder="Find strike"
          value={filter}
          onChange={(e) => set(e.target.value.trim())}
        />
        <button
          disabled={!atm}
          onClick={() => {
            set('')
            dialog.current?.querySelector('[data-atm=true]')?.scrollIntoView({ block: 'center' })
          }}
        >
          ATM {atm}
        </button>
      </div>
      <div className="strike-label">
        <span>CALL · LTP</span>
        <span>STRIKE</span>
        <span>PUT · LTP</span>
      </div>
      <section>
        {!rows.length && <p>{ready ? 'No matching strikes' : 'Waiting for strikes'}</p>}
        {rows.map((r) => {
          const leg = (side: 'CE' | 'PE') => {
            const call = side === 'CE',
              l = call ? r.ce : r.pe,
              t = l?.symbol ? getTick(l.symbol, foExchange) : undefined
            const interest = call ? oi.get(r.strike)?.call_oi : oi.get(r.strike)?.put_oi
            return (
              <button
                aria-label={'Select ' + r.strike + ' ' + side}
                aria-pressed={String(r.strike) === (call ? ce : pe)}
                disabled={!l?.symbol || l.exists === false}
                onClick={() => choose(side, String(r.strike))}
              >
                <small>OI {interest?.toLocaleString('en-IN') ?? '—'}</small>
                <span>
                  {price(t?.bid ?? l?.bid)} / {price(t?.ask ?? l?.ask)}
                </span>
                <b>{price(t?.ltp ?? l?.ltp)}</b>
              </button>
            )
          }
          return (
            <div key={r.strike} data-atm={atm === r.strike}>
              {leg('CE')}
              <strong>
                {r.strike}
                {r.strike === atm && <small>ATM</small>}
              </strong>
              {leg('PE')}
            </div>
          )
        })}
      </section>
      <small>Open interest · Bid / Ask · Last price</small>
    </dialog>
  )
}
