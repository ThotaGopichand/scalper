import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Check,
  ChevronRight,
  Clock3,
  Search,
  LockKeyhole,
  UnlockKeyhole,
  Minus,
  Plus,
  MoveUpRight,
  MoveDownRight,
  ChartNoAxesCombined,
  Rows3,
} from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type {
  OptionChainRow,
  OptionType,
  ScalpingPositionRow,
  ScalpingRiskGuardState,
} from '@/types/scalping'
import type { Trade } from '@/types/trading'
import type { TickView } from '@/lib/scalpingTick'
import { fillsCsv, sessionReview } from '@/lib/scalpingSession'
import { priceDecimals } from '@/lib/scalpingPrice'
import './terminal.css'

export const money = (n: number, decimals = 2) =>
  Number.isFinite(n)
    ? (n < 0 ? '−' : '') +
      '₹' +
      Math.abs(n).toLocaleString('en-IN', {
        maximumFractionDigits: decimals,
        minimumFractionDigits: decimals,
      })
    : '—'
export function Mark() {
  return (
    <svg className="st-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor" />
      <path d="M7 21 14 9h5l-7 12zM14 23l7-12h5l-7 12z" fill="#071816" />
    </svg>
  )
}

export function Clock() {
  const [time, set] = useState(Date.now)
  useEffect(() => {
    const h = window.setInterval(() => set(Date.now()), 1000)
    return () => window.clearInterval(h)
  }, [])
  return (
    <span className="st-clock">
      <Clock3 size={13} />
      {new Date(time).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' })} IST
    </span>
  )
}

export function ArmButton({
  armed,
  onChange,
  locked,
}: {
  armed: boolean
  onChange: (v: boolean) => void
  locked: boolean
}) {
  return (
    <button
      className="st-arm"
      aria-pressed={armed}
      disabled={!armed && locked}
      type="button"
      onClick={() => onChange(!armed)}
      title={armed ? 'Disarm manual orders' : 'Enable one-click manual orders'}
    >
      {armed ? <UnlockKeyhole size={15} /> : <LockKeyhole size={15} />}
      {armed ? 'Armed' : 'Arm'}
      <span> manual</span>
    </button>
  )
}

export function SizeControl({
  value,
  max,
  onChange,
  equity = false,
  lot = 1,
}: {
  value: number
  max?: number
  onChange: (v: number) => void
  equity?: boolean
  lot?: number
}) {
  const change = (v: number) => {
    if (Number.isSafeInteger(v) && v >= 1 && (!max || v <= max)) onChange(v)
  }
  const unit = equity ? 'shares' : 'lots'
  return (
    <div className="st-size">
      <div className="st-step">
        <button
          type="button"
          aria-label={`Decrease ${unit}`}
          onClick={() => change(value - 1)}
          disabled={value <= 1}
        >
          <Minus size={15} />
        </button>
        <div>
          {equity ? (
            <input
              aria-label="Shares"
              type="number"
              min={1}
              step={1}
              value={value}
              onChange={(e) => change(+e.target.value)}
            />
          ) : (
            <b>{value}</b>
          )}{' '}
          {equity ? 'qty' : value === 1 ? 'lot' : 'lots'}
        </div>
        <button
          type="button"
          aria-label={`Increase ${unit}`}
          onClick={() => change(value + 1)}
          disabled={max != null && value >= max}
        >
          <Plus size={15} />
        </button>
      </div>
      {!equity && (
        <div className="st-presets">
          {[1, 2, 3, 5].map((n) => (
            <button
              key={n}
              type="button"
              disabled={max != null && n > max}
              aria-pressed={value === n}
              onClick={() => change(n)}
            >
              {n}
            </button>
          ))}
          <span>{lot > 0 ? `${value * lot} qty` : '—'}</span>
        </div>
      )}
    </div>
  )
}

export function Price({ tick, exchange }: { tick?: TickView; exchange?: string }) {
  const pct = tick?.change_percent
  return (
    <span className="st-price">
      <strong>
        {tick?.ltp != null
          ? tick.ltp.toLocaleString('en-IN', {
              minimumFractionDigits: priceDecimals(exchange),
              maximumFractionDigits: priceDecimals(exchange),
            })
          : '—'}
      </strong>
      {pct != null && (
        <span className={pct >= 0 ? 'st-gain' : 'st-loss'}>
          {pct >= 0 ? <MoveUpRight size={13} /> : <MoveDownRight size={13} />}
          {Math.abs(pct).toFixed(2)}%
        </span>
      )}
    </span>
  )
}

export function DayRange({ tick }: { tick?: TickView }) {
  if (!tick?.high || !tick.low || !tick.ltp || tick.high <= tick.low) return null
  const { ltp, high, low } = tick
  return (
    <span
      role="img"
      className="st-range"
      title="Session range"
      aria-label={`Session low ${low}, high ${high}`}
    >
      {low.toLocaleString('en-IN', { maximumFractionDigits: 4 })}
      <span>
        <i style={{ left: `${Math.min(100, Math.max(0, ((ltp - low) / (high - low)) * 100))}%` }} />
      </span>
      {high.toLocaleString('en-IN', { maximumFractionDigits: 4 })}
    </span>
  )
}

export type WorkspaceAction = {
  label: string
  hint?: string
  run: () => void
  active?: boolean
  disabled?: boolean
}
export function CommandMenu({
  open,
  close,
  actions,
}: {
  open: boolean
  close: () => void
  actions: WorkspaceAction[]
}) {
  const [q, setQ] = useState('')
  const [cursor, setCursor] = useState(0)
  const list = actions.filter((a) => a.label.toLowerCase().includes(q.trim().toLowerCase()))
  const execute = (action?: WorkspaceAction) => {
    if (!action || action.disabled) return
    close()
    action.run()
  }
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) {
      setQ('')
      setCursor(0)
    }
  }, [open])
  useEffect(() => {
    ref.current?.children[cursor]?.scrollIntoView?.({ block: 'nearest' })
  }, [cursor])
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="st-dialog st-command" aria-describedby={undefined}>
        <DialogTitle>Workspace</DialogTitle>
        <label className="st-search">
          <Search size={16} />
          <input
            aria-label="Search tools and views"
            placeholder="Search tools and views"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setCursor(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setCursor(
                  (v) =>
                    (v + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % Math.max(list.length, 1)
                )
              } else if (e.key === 'Enter') {
                e.preventDefault()
                execute(list[cursor])
              }
            }}
          />
        </label>
        <div className="st-choice" ref={ref}>
          {list.map((a, i) => (
            <button
              key={a.label}
              type="button"
              data-picked={i === cursor}
              disabled={a.disabled}
              onClick={() => execute(a)}
            >
              <span>{a.label}</span>
              {a.active ? (
                <Check size={16} />
              ) : a.hint ? (
                <kbd>{a.hint}</kbd>
              ) : (
                <ChevronRight size={15} />
              )}
            </button>
          ))}
          {!list.length && <p>No matching views</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

type ChainProps = {
  open: boolean
  close: () => void
  chain: OptionChainRow[]
  call: string
  put: string
  atm?: number
  underlying: string
  exchange: string
  expiry: string
  getTick: (s: string, exchange: string) => TickView | undefined
  select: (strike: string, side: OptionType | 'both') => void
}
export function StrikePicker(p: ChainProps) {
  const [q, setQ] = useState('')
  const [near, setNear] = useState(false)
  const at = p.atm
  const center = p.chain.findIndex((r) => r.strike === at)
  const ref = useRef<HTMLDivElement>(null)
  const indexOnOpen = useRef(false)
  useEffect(() => {
    if (!p.open) {
      setQ('')
      indexOnOpen.current = false
      return
    }
    if (center !== -1 && !indexOnOpen.current) {
      const id = requestAnimationFrame(() => {
        if (ref.current) {
          ref.current.scrollIntoView?.({ block: 'center' })
          indexOnOpen.current = true
        }
      })
      return () => cancelAnimationFrame(id)
    }
  }, [p.open, center])
  const rows = p.chain.filter(
    (r, i) =>
      (!near || center === -1 || Math.abs(i - center) <= 3) && String(r.strike).includes(q.trim())
  )
  const pick = (n: number, side: OptionType | 'both') => {
    p.select(String(n), side)
    p.close()
  }
  return (
    <Dialog
      open={p.open}
      onOpenChange={(v) => {
        if (!v) p.close()
      }}
    >
      <DialogContent
        className="st-dialog st-chain"
        onOpenAutoFocus={(event) => {
          if (window.matchMedia?.('(pointer: coarse)').matches) {
            event.preventDefault()
            ref.current?.focus({ preventScroll: true })
          }
        }}
      >
        <DialogTitle>
          <Rows3 size={18} /> Option chain
        </DialogTitle>
        <DialogDescription>
          {p.underlying} · {p.expiry} · Select a premium for one leg or a strike for both. No orders
          are sent.
        </DialogDescription>
        <div className="st-line">
          <label className="st-search">
            <Search size={16} />
            <input
              aria-label="Filter strikes"
              inputMode="decimal"
              placeholder="Filter strikes"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="st-btn"
            aria-pressed={near}
            onClick={() => setNear((v) => !v)}
          >
            Near ATM
          </button>
        </div>
        <div className="st-chain-head">
          <span>Calls · CE</span>
          <span>Strike</span>
          <span>Puts · PE</span>
        </div>
        <div className="st-ladder">
          {rows.map((row) => {
            const n = row.strike
            const side = (kind: OptionType) => {
              const leg = kind === 'CE' ? row.ce : row.pe
              const tick = leg?.symbol ? p.getTick(leg.symbol, p.exchange) : undefined
              const value = tick?.ltp ?? leg?.ltp
              return (
                <button
                  type="button"
                  data-kind={kind}
                  aria-pressed={(kind === 'CE' ? p.call : p.put) === String(n)}
                  onClick={() => pick(n, kind)}
                  disabled={!leg?.symbol || leg.exists === false}
                  aria-label={`Select ${n} ${kind}`}
                >
                  <b>{value && value > 0 ? value.toFixed(priceDecimals(p.exchange)) : '—'}</b>
                  <small>
                    {tick?.change_percent != null
                      ? `${(tick.change_percent > 0 ? '+' : '') + tick.change_percent.toFixed(1)}%`
                      : leg?.label}
                  </small>
                </button>
              )
            }
            return (
              <div
                className="st-strike"
                key={n}
                tabIndex={-1}
                data-atm={n === at}
                ref={n === at ? ref : undefined}
              >
                {side('CE')}
                <button
                  type="button"
                  disabled={
                    !row.ce?.symbol ||
                    !row.pe?.symbol ||
                    row.ce.exists === false ||
                    row.pe.exists === false
                  }
                  aria-label={`Select both ${n}`}
                  onClick={() => pick(n, 'both')}
                >
                  {n}
                  {n === at && <small>ATM</small>}
                </button>
                {side('PE')}
              </div>
            )
          })}
          {rows.length === 0 && (
            <p>
              {p.chain.length ? 'No matching strikes' : 'No contracts available for this expiry'}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function exportFills(trades: Trade[], mode: string) {
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', fillsCsv(trades)], { type: 'text/csv;charset=utf-8' })
  )
  const link = document.createElement('a')
  link.href = url
  link.download =
    'scalper-' +
    mode +
    '-' +
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) +
    '.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function SessionReview({
  open,
  close,
  trades,
  positions,
  mode,
  risk,
}: {
  open: boolean
  close: () => void
  trades: Trade[]
  positions: ScalpingPositionRow[]
  mode: string
  risk: ScalpingRiskGuardState | null
}) {
  const [filter, setFilter] = useState('All')
  if (!open) return null
  const { stats, curve, drawdown, closed } = sessionReview(trades, positions)
  const hi = Math.max(...curve),
    lo = Math.min(...curve)
  const y = (v: number) => (hi === lo ? 55 : 10 + ((hi - v) * 90) / (hi - lo))
  const x = (index: number) => 10 + (index * 480) / Math.max(1, curve.length - 1)
  const line = curve.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  const color = stats.netPnl >= 0 ? '#42d7ad' : '#ff818d'
  const filtered = closed
    .filter((t) => filter === 'All' || (filter === 'Wins' ? t.totalPnl > 0 : t.totalPnl < 0))
    .reverse()
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="st-dialog st-review">
        <DialogTitle>
          <ChartNoAxesCombined size={18} />
          Session review
        </DialogTitle>
        <DialogDescription>
          Today · {mode === 'live' ? 'Live' : 'Sandbox'} · Closed trades before charges
        </DialogDescription>
        <div className="st-report-stats">
          {[
            ['Realized P&L', money(stats.netPnl)],
            ['Win rate', closed.length ? `${stats.winRatePct}%` : '—'],
            ['Max drawdown', money(drawdown)],
          ].map(([key, val]) => (
            <div key={key}>
              <small>{key}</small>
              <strong>{val}</strong>
            </div>
          ))}
        </div>
        {closed.length > 0 ? (
          <div className="st-curve">
            <svg
              role="img"
              aria-label={`Cumulative realized P&L over ${closed.length} closed trades`}
              viewBox="0 0 500 110"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="st-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={color} stopOpacity=".25" />
                  <stop offset="1" stopColor={color} stopOpacity=".01" />
                </linearGradient>
              </defs>
              <polygon fill="url(#st-fill)" points={`10,110 ${line} 490,110`} />
              <line x1="0" x2="500" y1={y(0)} y2={y(0)} stroke="#475769" strokeDasharray="4 4" />
              <polyline fill="none" stroke={color} strokeWidth="2" points={line} />
              {curve.map((v, i) => (
                <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={color}>
                  <title>{money(v)}</title>
                </circle>
              ))}
            </svg>
            <div>
              <span>Start · ₹0</span>
              <span>
                {closed.length} closed · {stats.wins} won · {stats.losses} lost
              </span>
            </div>
          </div>
        ) : (
          <p>No completed round trips today. Open trades appear in Positions.</p>
        )}
        {risk && (
          <div className="st-line">
            Loss streak · {risk.consecutive_losses} / {risk.streak_limit}
            <span>Daily limit {money(risk.daily_loss_limit)}</span>
          </div>
        )}
        <div className="st-line">
          <div className="st-tabs">
            {['All', 'Wins', 'Losses'].map((f) => (
              <button
                type="button"
                key={f}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          <button
            className="st-btn"
            type="button"
            disabled={!trades.length}
            onClick={() => exportFills(trades, mode)}
          >
            <ArrowDownToLine size={15} />
            Fills CSV
          </button>
        </div>
        <div className="st-sessions">
          {filtered.map((t) => (
            <div key={t.id}>
              <span>
                {t.symbol}
                <small>
                  {t.product} · {t.side} · {t.fillsCount} fills · {t.endTimestamp}
                </small>
              </span>
              <strong className={t.totalPnl >= 0 ? 'st-gain' : 'st-loss'}>
                {money(t.totalPnl)}
              </strong>
            </div>
          ))}
          {!filtered.length && !!closed.length && <p>No matching trades</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
