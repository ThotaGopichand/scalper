import { useState, useId } from 'react'
import './journal-history.css'
const valid = Number.isFinite
const rupee = (v) =>
  valid(v)
    ? '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '—'
const total = (s) => s?.chargesTotal ?? s?.charges?.totalCharges
const brokerage = (s) => s?.charges?.brokerage
export function feeSum(rows, read = total) {
  const values = rows.map((x) => read(x.snapshot)).filter(valid)
  return values.length ? rupee(values.reduce((a, b) => a + b, 0)) : '—'
}
export function DayFees({ stats }) {
  const fee = total(stats),
    broker = brokerage(stats),
    c = stats?.charges
  if (!valid(fee) && !c) return null
  return (
    <details className="jh-fees">
      <summary>
        <span>
          Total charges <b>{rupee(fee)}</b>
        </span>
        <span>
          Brokerage <b>{rupee(broker)}</b>
        </span>
        <span>
          Other charges <b>{rupee(valid(fee) && valid(broker) ? fee - broker : null)}</b>
        </span>
        <small>View breakdown</small>
      </summary>
      {Object.entries({
        STT: c?.stt,
        'Exchange + SEBI': c?.exchangeAndSebi,
        GST: c?.gst,
        'Stamp duty': c?.stampDuty,
      }).map(([name, v]) => (
        <div key={name}>
          {name}
          <b>{rupee(v)}</b>
        </div>
      ))}
    </details>
  )
}
export function HistoryGraph({ rows, go }) {
  const [mode, select] = useState('Daily net')
  const [point, highlight] = useState(null)
  const id = useId()
  let sum = 0
  const values = rows.flatMap(({ date, snapshot }) => {
    const net = snapshot?.netMtm
    const amount = mode === 'Charges' ? total(snapshot) : net
    if (!valid(amount)) return []
    sum += amount
    return [{ date, v: mode === 'Cumulative' ? sum : amount }]
  })
  const last = values.at(-1)
  const active = values.find((x) => x.date === point) ?? last
  const lo = Math.min(0, ...values.map((x) => x.v)),
    hi = Math.max(0, ...values.map((x) => x.v))
  const y = (v) => 12 + (108 * (hi - v)) / (hi - lo || 1)
  const points = values.map((x, i) => ({
    ...x,
    x: last === values[0] ? 180 : 12 + (336 * i) / (values.length - 1),
    y: y(x.v),
  }))
  const path = points.map(({ x, y }) => x + ',' + y).join(' ')
  const tone = mode === 'Charges' ? '#ffc075' : '#62e4c6'
  const label = (d) =>
    new Date(d + 'T00:00Z').toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    })
  return (
    <div className="jh-chart">
      <div className="jh-options">
        {['Daily net', 'Cumulative', 'Charges'].map((m) => (
          <button
            key={m}
            aria-pressed={m === mode}
            onClick={() => {
              select(m)
              highlight(null)
            }}
          >
            {m}
          </button>
        ))}
      </div>
      {active ? (
        <>
          <button className="jh-readout" onClick={() => go(active.date)}>
            {label(active.date)} · {mode}
            <b style={{ color: active.v < 0 ? '#ff9c9e' : tone }}>{rupee(active.v)} ›</b>
          </button>
          <svg
            viewBox="0 0 360 134"
            role="img"
            aria-label={mode + ' for ' + points.length + ' saved days'}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              const x = (360 * (e.clientX - box.left)) / box.width
              highlight(
                points.reduce((a, b) => (Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b)).date
              )
            }}
          >
            <defs>
              <linearGradient id={id} x2="0" y2="1">
                <stop stopColor={tone} stopOpacity=".22" />
                <stop offset="100%" stopColor={tone} stopOpacity=".01" />
              </linearGradient>
            </defs>
            {[12, 48, 84, 120].map((h) => (
              <path key={h} d={'M12 ' + h + 'H348'} stroke="#243b51" />
            ))}
            <path d={'M12 ' + y(0) + 'H348'} stroke="#8aa4be" strokeDasharray="3 4" />
            {points.length > 1 && (
              <>
                <polygon points={'12,120 ' + path + ' 348,120'} fill={'url(#' + id + ')'} />
                <polyline
                  points={path}
                  fill="none"
                  stroke={tone}
                  strokeWidth="2.3"
                  strokeLinejoin="round"
                />
              </>
            )}
            {points.map(({ date, x, y, v }, i) => (
              <g key={date} onClick={() => highlight(date)}>
                {active.date === date && (
                  <path
                    d={'M' + x + ' 8V125'}
                    stroke={tone}
                    strokeOpacity=".5"
                    strokeDasharray="2 3"
                  />
                )}
                <circle
                  cx={x}
                  cy={y}
                  r={active.date === date ? 5 : 3.2}
                  fill={v < 0 ? '#ff929a' : tone}
                  stroke="#102034"
                  strokeWidth="1.5"
                />
                <rect
                  x={x - Math.min(16, 168 / Math.max(1, points.length - 1))}
                  width={Math.min(32, 336 / Math.max(1, points.length - 1))}
                  height="130"
                  fill="transparent"
                >
                  <title>{label(date) + ' · ' + rupee(v)}</title>
                </rect>
              </g>
            ))}
          </svg>
          <div className="jh-dates">
            {values.map((x, i) =>
              i % Math.ceil(values.length / 6) === 0 || i === values.length - 1 ? (
                <button
                  key={x.date}
                  aria-pressed={active.date === x.date}
                  onClick={() => highlight(x.date)}
                >
                  {label(x.date)}
                </button>
              ) : null
            )}
          </div>
          <p>
            {values.length} saved {values.length === 1 ? 'day' : 'days'} · Missing values skipped
          </p>
        </>
      ) : (
        <p>No saved figures for this month.</p>
      )}
    </div>
  )
}
export function HistoryRows({ rows, go }) {
  const entries = rows.filter((r) => r.snapshot).reverse()
  if (!entries.length) return null
  return (
    <div className="jh-table">
      <h3>Daily results</h3>
      <div>
        <span>Date</span>
        <span>Net P&amp;L</span>
        <span>Brokerage</span>
        <span>Total fees</span>
      </div>
      {entries.map(({ date, snapshot: s }) => (
        <button key={date} onClick={() => go(date)}>
          <span>{date.slice(-2)}</span>
          <b className={s.netMtm < 0 ? 'loss' : s.netMtm > 0 ? 'gain' : ''}>{rupee(s.netMtm)}</b>
          <span>{rupee(brokerage(s))}</span>
          <span>{rupee(total(s))}</span>
        </button>
      ))}
      <p>Total fees include brokerage. Select a day for the breakdown.</p>
    </div>
  )
}
