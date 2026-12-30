import { deskStore } from '@/lib/deskStore'
import { useEffect, useState } from 'react'
import { scalpingApi } from '@/api/scalping'
import { parseBookTimestampMs } from '@/lib/scalpingBooks'
import { analyze, cash, estimate, type Round } from '@/lib/desk'
import { istDateString } from '@/lib/scalpingJournal'
import type { BrokerageRate } from '@/lib/scalpingCharges'

type Candle = { time: number; open: number; high: number; low: number; close: number }
type Saved = Round & {
  date: string
  fills?: { action: string; price: number; qty: number; time: string }[]
}
function wall(ts?: string) {
  const d = new Date(parseBookTimestampMs(ts))
  return (d.valueOf() - d.getTimezoneOffset() * 60000) / 1000
}
const clock = (t: number) => new Date(t * 1000).toISOString().slice(11, 16)
function plot(data: number[], h = 130) {
  const lo = Math.min(...data),
    hi = Math.max(...data)
  return data
    .map((v, i) =>
      [
        (i * 584) / Math.max(data.length - 1, 1) + 8,
        h - 8 - ((v - lo) * (h - 16)) / (hi - lo || 1),
      ].join(',')
    )
    .join(' ')
}
export function Curve({ data }: { data: number[] }) {
  return (
    <svg viewBox="0 0 600 130" role="img" aria-label="Cumulative estimated net P&L">
      <defs>
        <linearGradient id="fillCurve" x2="0" y2="1">
          <stop stopColor="#4ae2b8" stopOpacity=".3" />
          <stop offset="100%" stopColor="#4ae2b8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={'8,130 ' + plot(data) + ' 592,130'} fill="url(#fillCurve)" />
      <polyline points={plot(data)} fill="none" stroke="#5edcbc" strokeWidth="2.5" />
    </svg>
  )
}
export function Review({
  today,
  rate,
  symbol,
  mode,
}: {
  mode: string
  today: Round[]
  rate: BrokerageRate
  symbol?: string
}) {
  const [rows, set] = useState<Saved[]>([]),
    [info, msg] = useState('Loading history…'),
    [selected, pick] = useState<Saved>(),
    [range, filter] = useState(30)
  useEffect(() => {
    let mounted = true
    Promise.all([
      scalpingApi.getJournal(120),
      deskStore<{ date: string; rounds: Round[] }[]>(mode, 'read').catch(() => null),
    ])
      .then(([r, archive]) => {
        if (!mounted) return
        if (r.status !== 'success' || !Array.isArray(r.data)) throw Error()
        const days = r.data.flatMap((d) => {
          const x = d.snapshot as { rounds?: Round[] } | null
          return (x?.rounds || []).map((a) => ({ ...a, date: d.date }))
        })
        const all = new Map(days.map((t) => [t.date + t.id, t]))
        if (Array.isArray(archive))
          for (const d of archive)
            for (const t of d.rounds) all.set(d.date + t.id, { ...t, date: d.date })
        set([...all.values()])
        msg(archive ? '' : 'Using calendar snapshots. Detailed archive unavailable.')
      })
      .catch(() => {
        if (mounted) msg('History unavailable. Showing current session only.')
      })
    return () => {
      mounted = false
    }
  }, [])
  const now = istDateString(),
    threshold = istDateString(new Date(Date.now() - (range - 1) * 86400000))
  const all = [
    ...today.map((t) => ({ ...t, date: now })),
    ...rows.filter(
      (r) => (r.date !== now || !today.some((x) => x.id === r.id)) && r.date >= threshold
    ),
  ]
  const a = analyze(all)
  const sorted = all.filter((r) => !r.open && r.net != null).sort((x, y) => y.net! - x.net!)
  const nonzero = sorted.reduce((sum, x) => sum + Math.max(0, x.gross), 0)

  function exportData() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' })
    )
    const link = document.createElement('a')
    link.download = 'trades-' + now + '.json'
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 3000)
  }
  const [actual, reconcile] = useState('')
  const durations = all
    .filter((t) => !t.open && t.start && t.end)
    .map((t) => wall(t.end) - wall(t.start))
    .filter((n) => n >= 0 && n < 86400)
  if (selected)
    return (
      <Replay
        key={selected.symbol + selected.date}
        trade={selected}
        rate={rate}
        back={() => pick(undefined)}
      />
    )
  return (
    <>
      <div className="dx-row">
        <h3>Performance</h3>
        <button onClick={exportData} disabled={!all.length}>
          Export
        </button>
        <select
          aria-label="History period"
          value={range}
          onChange={(e) => {
            filter(+e.target.value)
            reconcile('')
          }}
        >
          {[1, 7, 30, 90, 365].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? 'Today' : n + ' days'}
            </option>
          ))}
        </select>
      </div>
      <p>{info || 'Latest 120 saved sessions • Closed trades with estimated net figures only'}</p>
      {a.count > 0 ? (
        <>
          <div className="dx-hero">
            <small>
              Net P&L after fees · {a.count} {a.count === 1 ? 'trade' : 'trades'}
            </small>
            <h2>{cash(a.equity)}</h2>
            <div>
              Gross P&L {cash(a.gross)} · Fees {cash(a.fees)}
            </div>
            <Curve data={a.curve} />
          </div>
          <div className="dx-stats">
            {Object.entries({
              'Win rate': ((100 * a.wins) / a.count).toFixed(1) + '%',
              'Profit factor': a.factor?.toFixed(2) ?? '—',
              Expectancy: cash(a.expectancy),
              Drawdown: cash(a.dd),
              'Avg win': cash(a.avgWin),
              'Avg loss': cash(a.avgLoss),
              'Est. charges': cash(a.fees),
              'Mean hold': durations.length
                ? Math.round(durations.reduce((x, y) => x + y, 0) / durations.length) + 's'
                : '—',
              Peak: cash(a.peak),
              'Peak retained': a.peak > 0 ? ((100 * a.equity) / a.peak).toFixed(1) + '%' : '—',
            }).map(([k, v]) => (
              <div key={k}>
                {k}
                <b>{v}</b>
              </div>
            ))}
          </div>
          <div className="dx-card">
            <strong>Trade review</strong>
            <p>
              Best · {sorted[0]?.symbol} {cash(sorted[0]?.net)}
              <br />
              Worst · {sorted.at(-1)?.symbol} {cash(sorted.at(-1)?.net)}
            </p>
            <p>
              Cost per trade {cash(a.fees / a.count)} · Fees as a share of gross winners{' '}
              {nonzero ? ((100 * a.fees) / nonzero).toFixed(1) + '%' : '—'}
            </p>
          </div>
          <details>
            <summary>By option, time, expiry and trade sequence</summary>
            {a.slices.map(([k, v]) => (
              <div key={k} className="dx-row">
                {k} · {v.count} trades <b className={v.pnl < 0 ? 'bad' : 'good'}>{cash(v.pnl)}</b>
              </div>
            ))}
          </details>
          <details>
            <summary>Compare contract note</summary>
            <p>
              Use total charges for the same trades. Per-trade rounding can differ from the daily
              total.
            </p>
            <input
              type="number"
              min="0"
              placeholder="Actual charges ₹"
              value={actual}
              onChange={(e) => reconcile(e.target.value)}
            />
            {actual && (
              <p>
                Actual less estimate {cash(+actual - a.fees)} · Adjusted net{' '}
                {cash(a.equity + a.fees - Number(actual))}
              </p>
            )}
          </details>
        </>
      ) : (
        <p>
          No recorded round trips yet. New completed sessions appear here as the terminal receives
          fills.
        </p>
      )}
      <div className="dx-row">
        <h3>Trade replay</h3>
        {symbol && (
          <button onClick={() => pick({ symbol, date: now, exchange: 'NFO', qty: 1 } as Saved)}>
            Practice · {symbol}
          </button>
        )}
      </div>
      {all.map((t, i) => (
        <button className="dx-row dx-wide" key={i} onClick={() => pick(t)}>
          <span>
            {t.symbol}
            <small>
              {t.date} · {t.qty} units · {t.open ? 'Open' : 'Replay ›'}
            </small>
          </span>
          <span style={{ textAlign: 'right' }}>
            <b>Net {cash(t.net)}</b>
            <small>Gross {cash(t.gross)}</small>
          </span>
        </button>
      ))}
    </>
  )
}
function Replay({ trade: t, rate, back }: { trade: Saved; rate: BrokerageRate; back: () => void }) {
  const [indexBars, setIndex] = useState<Candle[]>([])
  const [bars, set] = useState<Candle[]>([]),
    [reason, msg] = useState('Loading minute bars…'),
    [cursor, seek] = useState(0),
    [play, run] = useState(false),
    [buy, enter] = useState<number>(),
    [results, log] = useState<string[]>([]),
    [units, size] = useState(t.qty || 1)
  useEffect(() => {
    let active = true
    if (/^NIFTY\d/.test(t.symbol))
      void scalpingApi
        .getHistory('NIFTY', 'NSE_INDEX', '1m', t.date)
        .then((r) => {
          if (active)
            setIndex(
              (r.candles || [])
                .filter((x) => new Date(x.time * 1000).toISOString().slice(0, 10) === t.date)
                .sort((x, y) => x.time - y.time)
            )
        })
        .catch(() => {})
    scalpingApi
      .getHistory(t.symbol, t.exchange, '1m', t.date)
      .then((d) => {
        if (!active) return
        const candles = (d.candles || [])
          .filter((x) => new Date(x.time * 1000).toISOString().slice(0, 10) === t.date)
          .sort((x, y) => x.time - y.time)
        set(candles)
        msg(
          candles.length
            ? ''
            : 'No minute data for this contract and date. The broker may not retain expired options.'
        )
        seek(Math.max(0, candles.findIndex((c) => c.time >= wall(t.start)) - 8))
      })
      .catch(() => {
        if (active) msg('Unable to load broker history.')
      })
    return () => {
      active = false
    }
  }, [t])
  useEffect(() => {
    if (!play) return
    if (cursor >= bars.length - 1) {
      run(false)
      return
    }
    const id = setTimeout(() => seek(cursor + 1), 350)
    return () => clearTimeout(id)
  }, [cursor, play, bars])
  const b = bars[cursor],
    part = bars.slice(Math.max(0, cursor - 65), cursor + 1),
    lo = Math.min(...part.map((c) => c.low)),
    hi = Math.max(...part.map((c) => c.high)),
    y = (v: number) => 186 - ((v - lo) * 170) / (hi - lo || 1)
  const spot = indexBars.filter((x) => b && x.time <= b.time && x.time >= part[0]?.time)
  const at = (stamp?: string) =>
    indexBars.find((x) => stamp && wall(stamp) >= x.time && wall(stamp) < x.time + 60)?.close
  const held = bars.filter((c) => c.time >= wall(t.start) && c.time + 60 <= wall(t.end))
  return (
    <>
      <button onClick={back}>‹ Performance</button>
      <h3>
        {t.symbol} · {t.date}
      </h3>
      {t.id && (
        <p>
          Gross P&L {cash(t.gross)} · Net P&L {cash(t.net)}
        </p>
      )}
      {t.start && (
        <p>
          {t.start} · Buy {cash(t.buy)}
          <br />
          {t.end || 'Open'} · Sell {cash(t.sell)} · {t.qty} units
        </p>
      )}
      {held.length > 0 && t.side === 'BUY' && (
        <p>
          Full minutes held · MFE {cash(Math.max(0, ...held.map((c) => c.high - t.buy)))} / MAE{' '}
          {cash(Math.min(0, ...held.map((c) => c.low - t.buy)))} per unit
        </p>
      )}
      {t.fills?.length ? (
        <details>
          <summary>Executions ({t.fills.length})</summary>
          {t.fills.map((f, i) => (
            <div className="dx-row" key={i}>
              {f.time} · {f.action} {f.qty} <b>{cash(f.price)}</b>
            </div>
          ))}
        </details>
      ) : null}
      {reason && <p>{reason}</p>}
      {b && (
        <>
          <div className="dx-row">
            <small>Simulation only · 1m</small>
            <b>
              {clock(b.time)} IST · {cash(b.close)}
            </b>
          </div>
          <svg viewBox="0 0 600 205" style={{ background: '#09131e' }}>
            {part.map((c, i) => {
              const x = 10 + (i * 580) / Math.max(1, part.length - 1),
                color = c.close >= c.open ? '#54dcb2' : '#fa848a'
              return (
                <g key={c.time} stroke={color}>
                  <path d={'M' + x + ' ' + y(c.low) + 'V' + y(c.high)} />
                  <path strokeWidth="5" d={'M' + x + ' ' + y(c.open) + 'V' + (y(c.close) + 0.3)} />
                  {[t.start, t.end].map((ts, n) =>
                    ts && wall(ts) >= c.time && wall(ts) < c.time + 60 ? (
                      <text key={n} x={x} y="200" fill="white">
                        {n ? 'X' : 'E'}
                      </text>
                    ) : null
                  )}
                </g>
              )
            })}
          </svg>
          {spot.length > 1 ? (
            <>
              <div className="dx-row">
                NIFTY 50 · minute close <b>{cash(spot.at(-1)?.close)}</b>
              </div>
              <Curve data={spot.map((x) => x.close)} />
              {t.start && (
                <p>
                  Index close in entry minute {cash(at(t.start))} · Exit minute {cash(at(t.end))}
                </p>
              )}
            </>
          ) : (
            <p>Index history unavailable for this interval.</p>
          )}
          <input
            type="range"
            aria-label="Replay time"
            disabled={buy != null}
            value={cursor}
            max={bars.length - 1}
            onChange={(e) => {
              run(false)
              seek(+e.target.value)
            }}
          />
          <div className="dx-row">
            <button onClick={() => run(!play)}>{play ? 'Pause' : 'Play'}</button>
            <button disabled={cursor >= bars.length - 1} onClick={() => seek(cursor + 1)}>
              +1 minute
            </button>
            <label>
              Units{' '}
              <input
                style={{ width: 85 }}
                type="number"
                min="1"
                disabled={buy != null}
                value={units}
                onChange={(e) => size(Math.max(1, Math.floor(+e.target.value)))}
              />
            </label>
          </div>
          <p>
            Practice fills at candle close with estimated charges. No orders leave this simulator.
          </p>
          {buy == null ? (
            <button onClick={() => enter(cursor)}>Simulate buy</button>
          ) : (
            <button
              onClick={() => {
                const entry = bars[buy]
                log([
                  ...results,
                  clock(entry.time) +
                    ' → ' +
                    clock(b.time) +
                    ' · ' +
                    cash(
                      (b.close - entry.close) * units -
                        estimate(t.symbol, units, entry.close, b.close, rate)
                    ),
                ])
                enter(undefined)
              }}
            >
              Simulate exit · Entry {cash(bars[buy].close)}
            </button>
          )}
          {results.map((r, i) => (
            <p key={i}>{r}</p>
          ))}
        </>
      )}
    </>
  )
}
