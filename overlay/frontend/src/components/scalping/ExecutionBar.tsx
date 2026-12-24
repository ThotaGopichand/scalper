import { useEffect, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import type { IndexEntryState } from '@/hooks/useIndexEntry'
import type { ScalpingPositionRow as Row, ScalpingRiskGuardState as Risk } from '@/types/scalping'
import type { Trade } from '@/types/trading'
import type { PredefSLConfig } from '@/lib/scalpingSL'
import type { TickView } from '@/lib/scalpingTick'
import { halfLabel, sortTradesByTimeAsc } from '@/lib/scalpingBooks'
import { priceDecimals } from '@/lib/scalpingPrice'
import { showToast } from '@/utils/toast'

export function QuoteDetails({
  tick,
  quantity,
  cfg,
}: {
  tick?: TickView
  quantity: number
  cfg: PredefSLConfig
}) {
  const { bid, ask, ltp } = tick ?? {}
  const spread =
    bid && ask && bid > 0 && ask >= bid
      ? (ask - bid).toLocaleString('en-IN', { maximumFractionDigits: 4 })
      : null
  const loss =
    cfg.slOn && ltp ? Number(cfg.slValue) * (cfg.slUnit === 'PCT' ? ltp / 100 : 1) * quantity : 0
  return (
    <span className="block text-[11px] tabular-nums text-[#b4bfce]">
      {spread !== null ? 'Spread ' + spread : 'Spread —'}
      {Number.isFinite(loss) && loss > 0
        ? ' · SL ≈ ₹' + Math.round(loss).toLocaleString('en-IN')
        : ''}
    </span>
  )
}

type Props = {
  rows: Row[]
  risk: Risk | null
  unavailable: boolean
  mode: string
  entries: IndexEntryState[]
  busy: boolean
  onHalf: (r: Row) => void
  onBE: (r: Row) => void
  onExit: (r: Row) => void
  lotSize: (r: Row) => number | null | undefined
  onCancel: (id: string) => Promise<boolean>
  onRefresh: () => void
  armed: boolean
  onDisarm: () => void
  warning: string
  pending: string[]
  lastTick?: number
  feed: string
  orderMs: number | null
  slip: string
  trades: Trade[]
}

function FillReplay({ trades }: { trades: Trade[] }) {
  const [cursor, setCursor] = useState(0)
  const ordered = sortTradesByTimeAsc(trades)
  const index = Math.min(cursor, ordered.length - 1)
  const t = ordered[index]
  if (!t) return null
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[#303945] py-1">
      <strong>
        Fill replay · {index + 1}/{ordered.length}
      </strong>
      <input
        type="range"
        aria-label="Replay fill"
        min={0}
        max={ordered.length - 1}
        value={index}
        onChange={(e) => setCursor(Number(e.target.value))}
      />
      <span>
        {t.timestamp} · {t.action} {t.quantity} {t.symbol} · ₹{t.average_price}
      </span>
    </div>
  )
}

export function ExecutionBar(p: Props) {
  const [now, setNow] = useState(Date.now)
  const [details, setDetails] = useState(false)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState('')
  const [pause, setPause] = useState(false)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  useEffect(() => {
    setPause(false)
    setNotice('')
    setDetails(false)
  }, [p.mode])
  const paused = pause || Boolean(p.risk?.entries_paused)
  const age = p.lastTick ? Math.max(0, (now - p.lastTick) / 1000) : null
  const left =
    p.risk && !p.unavailable && p.risk.opening_capital > 0
      ? Math.max(0, p.risk.daily_pnl - p.risk.daily_loss_limit)
      : null
  const emergency = async (resume: boolean) => {
    if (
      !window.confirm(
        resume
          ? 'Allow new entries again? Manual trading stays disarmed.'
          : 'Pause new scalper entries, cancel pending scalper entries and exit all tracked positions in this mode?'
      )
    )
      return
    p.onDisarm()
    setWorking(true)

    try {
      const r = await scalpingApi.emergency(p.mode, resume)
      if (r.status !== 'success') throw new Error()
      setPause(!resume)
      setNotice(resume ? '' : (r.message ?? 'Check positions'))
    } catch (error) {
      const e = error as { response?: { data?: { message?: string } } }
      setNotice(
        e.response?.data?.message ??
          'Emergency action unconfirmed. Verify broker orders and positions.'
      )
    } finally {
      setWorking(false)
      p.onRefresh()
    }
  }
  const alert = [
    p.warning,
    p.unavailable ? 'Risk unavailable · entries disabled' : '',
    p.risk?.pending_orders ? 'Order unconfirmed · check broker and protection' : '',
    p.risk?.monitor_connected === false &&
    (p.entries.length || p.rows.some((row) => row.sl || row.target))
      ? 'Server monitor disconnected · check protection'
      : '',
    notice,
  ]
    .filter(Boolean)
    .join(' · ')
  const ctl =
    'rounded border border-[#384451] bg-[#202833] px-2 py-1 hover:bg-[#313d49] disabled:opacity-50 pointer-coarse:min-h-11'
  return (
    <section
      aria-label="Execution and protection"
      className="shrink-0 border-y border-[#343d49] bg-[#141a22] px-2 text-[12px] tabular-nums text-[#dce4ed]"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap py-1 sm:flex-nowrap">
        <span
          className={p.mode === 'live' ? 'font-bold text-[#ffabb0]' : 'font-bold text-amber-300'}
        >
          Orders · {p.mode === 'live' ? 'LIVE' : 'Sandbox'}
        </span>
        <div className="order-last flex min-w-0 grow basis-full items-center gap-x-3 overflow-x-auto sm:order-none sm:basis-0">
          {p.armed ? (
            <button
              type="button"
              className={ctl + ' font-semibold text-amber-300'}
              onClick={p.onDisarm}
            >
              Disarm manual
            </button>
          ) : (
            <span>Manual off</span>
          )}
          <span className={age === null || age > 5 ? 'text-amber-300' : 'text-[#61e7bd]'}>
            Feed · {p.feed} · {age === null ? '—' : age.toFixed(1) + 's'}
          </span>
          <span>
            Loss room {left === null ? '—' : '₹' + Math.round(left).toLocaleString('en-IN')}
          </span>
          {p.orderMs !== null && <span>Fill check {p.orderMs} ms</span>}
          {p.slip && <span>Slippage {p.slip}</span>}
        </div>
        <button
          type="button"
          className={ctl + ' ml-auto ' + (p.entries.length ? 'text-amber-300' : '')}
          aria-expanded={details}
          onClick={() => setDetails((v) => !v)}
        >
          Auto {p.entries.length}
          <span className="hidden sm:inline"> · Fills {p.trades.length}</span> {details ? '▴' : '▾'}
        </button>
        <button
          type="button"
          className="shrink-0 rounded bg-[#701a28] px-3 py-1 font-semibold text-rose-100 pointer-coarse:min-h-11"
          disabled={working}
          onClick={() => emergency(false)}
        >
          {working ? 'Checking…' : 'Pause & exit'}
        </button>
      </div>
      {(alert || p.pending.length > 0 || paused) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-1 pb-1 text-amber-300"
        >
          {[paused ? 'Entries paused' : '', ...new Set(p.pending), alert]
            .filter(Boolean)
            .join(' · ')}
          {paused && (
            <button
              type="button"
              disabled={working}
              onClick={() => emergency(true)}
              className={ctl}
            >
              Resume entries
            </button>
          )}
        </div>
      )}
      {details && (
        <div className="max-h-36 overflow-auto">
          {p.entries.map((e) => (
            <div key={e.entryId} className="flex items-center justify-between gap-2 py-1">
              <span>
                {e.symbol} · {e.expiry} · {e.lots} × ATM {e.optionType}{' '}
                {e.triggerDir === 'above' ? '≥' : '≤'} {e.triggerPrice} · {e.product}
              </span>
              <button
                type="button"
                className={ctl}
                onClick={async () => {
                  if (await p.onCancel(e.entryId)) showToast.info('Auto-entry cancelled', 'orders')
                }}
              >
                Cancel entry
              </button>
            </div>
          ))}
          {!p.entries.length && !p.trades.length && <div>No active entries or fills today</div>}
          <FillReplay trades={p.trades} />
        </div>
      )}
      {!!p.rows.length && (
        <div className="max-h-28 overflow-auto">
          {p.rows.map((r) => {
            const lot = p.lotSize(r)
            const profit = r.avgPrice > 0 && r.ltp > 0 && (r.ltp - r.avgPrice) * r.netQty > 0
            const improve = !r.sl || (r.avgPrice - r.sl) * r.netQty > 0
            const price = (v: number | null) =>
              v != null && v > 0 ? v.toFixed(priceDecimals(r.exchange)) : '—'
            return (
              <div
                key={r.exchange + ':' + r.symbol + ':' + r.product}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#303945] py-1"
              >
                <strong>
                  {r.symbol} · {r.product} · {r.netQty}
                </strong>
                <span>
                  Avg {price(r.avgPrice)} · LTP {price(r.ltp)}
                </span>
                <span className={r.unrealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                  P&amp;L ₹{r.unrealizedPnl.toFixed(2)}
                </span>
                <span className={r.sl ? 'text-emerald-300' : 'text-amber-300'}>
                  {r.sl ? 'SL saved' : 'SL'} {price(r.sl)} · TP {price(r.target)}
                </span>
                <div className="ml-auto flex gap-1">
                  {profit && improve && (
                    <button
                      type="button"
                      className={ctl}
                      disabled={p.busy}
                      onClick={() => p.onBE(r)}
                    >
                      SL to entry
                    </button>
                  )}
                  {lot != null && lot > 0 && Math.abs(r.netQty) >= 2 * lot && (
                    <button
                      type="button"
                      className={ctl}
                      disabled={p.busy}
                      onClick={() => p.onHalf(r)}
                    >
                      {halfLabel(r.netQty, lot)}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={p.busy}
                    className={ctl + ' text-rose-300'}
                    onClick={() => p.onExit(r)}
                  >
                    Exit leg
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
