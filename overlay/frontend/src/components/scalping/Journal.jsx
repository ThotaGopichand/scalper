import {
  CalendarDays,
  ChartSpline,
  List,
  NotebookPen,
  Download,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import './journal.css'
import { DayFees, HistoryGraph, HistoryRows, feeSum } from './JournalHistory'
const un = (value) =>
  (value < 0 ? '−' : '+') +
  '₹' +
  Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
import * as V from 'react'
import { scalpingApi as L } from '@/api/scalping'
import { istDateString as on } from '@/lib/scalpingJournal'
const fn = () => new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST'
export function Journal(props) {
  const { close, appMode, brokerName, tradeSessions } = props,
    { useState: S, useEffect: E, useRef: R } = V
  const [pane, view] = S('calendar')
  const [tab, setTab] = S('calendar')
  const today = on(),
    [date, pick] = S(today),
    [rows, set] = S(null),
    [error, fail] = S(''),
    [saving, busy] = S(false),
    [msg, tell] = S(''),
    [query, search] = S(''),
    dialog = R(null)
  const empty = { setup: '', focus: '', notes: '', lesson: '' },
    [form, edit] = S(empty)
  const decode = (text) => {
    try {
      let x = JSON.parse(text)
      if (x?.journal === 2 && Object.keys(empty).every((k) => typeof x[k] === 'string')) return x
    } catch {}
    return { ...empty, notes: text || '' }
  }
  const encode = (x) => JSON.stringify({ journal: 2, ...x })
  const saved = (d) => decode(rows?.[d]?.notes),
    dirty = encode(form) !== encode(saved(date))
  const snap = props.snapshot,
    active = tradeSessions.length > 0 || snap.closedTrades > 0
  const live = date === today && active && snap.netMtm != null,
    stats = live ? snap : rows?.[date]?.snapshot
  const month = date.slice(0, 7),
    iso = (d) => d.toISOString().slice(0, 10),
    day = (n) => month + '-' + String(n).padStart(2, '0')
  const first = new Date(day(1) + 'T00:00Z'),
    end = new Date(first)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  const label = (d, opts) =>
    new Date(d + 'T00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts })
  const go = (d) => {
    if (saving || d > today || (d !== date && dirty && !confirm('Discard unsaved changes?'))) return
    if (d === date) return view('review')
    view('review')
    pick(d)
    edit(saved(d))
    tell('')
  }
  const shift = (n) => {
    let d = new Date(first)
    d.setUTCMonth(d.getUTCMonth() + n)
    go(iso(d))
    view('calendar')
  }
  const exit = () => {
    if (!saving && (!dirty || confirm('Discard unsaved changes?'))) close()
  }
  async function load() {
    fail('')
    try {
      let r = await L.getJournal(120)
      if (r.status !== 'success' || !Array.isArray(r.data)) throw Error()
      const all = Object.fromEntries(r.data.map((x) => [x.date, x]))
      set(all)
      edit(decode(all[date]?.notes))
    } catch {
      fail('Journal unavailable. Check your session and try again.')
    }
  }
  E(() => {
    let d = dialog.current
    if (d.showModal) d.showModal()
    else d.setAttribute('open', '')
    load()
    return () => d.close?.()
  }, [])
  E(() => {
    if (!dirty) return
    let f = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [dirty])
  async function save() {
    if (saving || !rows) return
    const payload = { date }
    if (dirty) payload.notes = encode(form)
    if (live) payload.snapshot = snap
    if (payload.notes?.length > 8000) return tell('Shorten your notes to save.')
    busy(true)
    tell('')
    try {
      const check = await L.getJournal(120)
      if (check.status !== 'success') throw Error()
      const latest = check.data.find((d) => d.date === date)
      if (dirty && (latest?.notes || '') !== (rows[date]?.notes || ''))
        return tell('Review changed on another device. Copy edits before reopening.')
      if (!latest && check.data.length >= 120 && date < check.data.at(-1).date)
        return tell('Outside loaded history. Choose a more recent day.')
      if (
        payload.snapshot &&
        ((latest?.snapshot?.closedTrades || 0) > snap.closedTrades ||
          (latest?.snapshot?.charges?.executedOrders || 0) > (snap.charges?.executedOrders || 0))
      ) {
        if (!dirty) return tell('A newer snapshot already exists.')
        delete payload.snapshot
      }
      let r = await L.saveJournal(payload)
      if (r.status !== 'success' || r.data?.date !== date) throw Error()
      set((old) => ({ ...old, [date]: r.data }))
      tell('Saved · ' + fn())
    } catch {
      tell('Save failed. Your edits are still here. Retry.')
    } finally {
      busy(false)
    }
  }
  const data = Object.values(rows || {})
    .filter((x) => x.date.startsWith(month))
    .sort((a, b) => a.date.localeCompare(b.date))
  const days = data.filter((x) => Number.isFinite(x.snapshot?.netMtm)),
    sum = (k) => days.reduce((a, x) => a + (x.snapshot[k] || 0), 0)
  const color = (v) => (v > 0 ? 'gain' : v < 0 ? 'loss' : ''),
    money = (v) => (Number.isFinite(v) ? un(v) : '—')
  const compact = (v) =>
    Number.isFinite(v)
      ? Math.abs(v) >= 1000
        ? (v < 0 ? '−' : '') + (Math.abs(v) / 1000).toFixed(1) + 'k'
        : (v > 0 ? '+' : '') +
          v.toLocaleString('en-IN', { notation: 'compact', maximumFractionDigits: 0 })
      : '—'
  const matches = Object.keys(rows || {})
    .sort()
    .reverse()
    .filter((d) =>
      [d, ...Object.values(saved(d))].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    )
  function download() {
    const blob = new Blob(
      [
        JSON.stringify(
          Object.values(rows).map((x) => ({ ...x, review: decode(x.notes) })),
          null,
          2
        ),
      ],
      { type: 'application/json' }
    )
    let a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'journal-' + today + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  const field = (key, title, hint, multi = false) => {
    const Tag = multi ? 'textarea' : 'input'
    return (
      <label>
        {title}
        <Tag
          disabled={saving}
          value={form[key]}
          placeholder={hint}
          maxLength={multi ? 3200 : 140}
          onChange={(e) => {
            edit({ ...form, [key]: e.target.value })
            tell('')
          }}
        />
      </label>
    )
  }
  E(() => {
    let el = dialog.current
    el.scrollTop = 0
    let prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [pane, tab, date])
  return (
    <dialog
      ref={dialog}
      id="jcal"
      data-desk-modal=""
      aria-label="Trading journal"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        exit()
      }}
    >
      <div className="jbar">
        <h2>Journal</h2>
        <small>{String(appMode || brokerName || '').toUpperCase()} · IST</small>
        <button
          disabled={!rows}
          onClick={download}
          title="Export all loaded days"
          aria-label="Export"
        >
          <Download size={16} />
          <span>Export</span>
        </button>
        <button aria-label="Close journal" onClick={exit}>
          <X size={19} />
        </button>
      </div>
      {!rows ? (
        <section>
          {error || 'Loading sessions…'} {error && <button onClick={load}>Retry</button>}
        </section>
      ) : (
        <>
          <nav aria-label="Journal views" data-review={pane === 'review'}>
            {[
              ['calendar', 'Calendar', CalendarDays],
              ['trend', 'Trend', ChartSpline],
              ['history', 'History', List],
              ['review', dirty ? 'Review •' : 'Review', NotebookPen],
            ].map(([key, title, Icon]) => (
              <button
                key={key}
                className={'jt-' + key}
                aria-pressed={key === 'review' ? pane === 'review' : tab === key}
                onClick={() => {
                  if (key !== 'review') setTab(key)
                  view(key === 'review' ? 'review' : 'calendar')
                }}
              >
                <Icon size={15} />
                {title}
              </button>
            ))}
          </nav>
          <div className={'jbody ' + pane}>
            <section>
              <div className="jrow">
                <h3>{label(day(1), { month: 'long', year: 'numeric' })}</h3>
                <div>
                  <button onClick={() => shift(-1)} aria-label="Previous month">
                    <ChevronLeft size={17} />
                  </button>{' '}
                  <button onClick={() => go(today)}>Today</button>{' '}
                  <button
                    disabled={month === today.slice(0, 7)}
                    onClick={() => shift(1)}
                    aria-label="Next month"
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
              </div>
              <div className="jkpi">
                {[
                  ['Net P&L', days.length ? money(sum('netMtm')) : '—'],
                  [
                    'Green days',
                    days.length
                      ? days.filter((x) => x.snapshot.netMtm > 0).length + ' / ' + days.length
                      : '—',
                  ],
                  ['Brokerage', feeSum(data, (s) => s?.charges?.brokerage)],
                  ['Total charges', feeSum(data)],
                ].map(([t, v], i) => (
                  <div key={t}>
                    {t}
                    <strong className={i === 0 ? color(sum('netMtm')) : ''}>{v}</strong>
                  </div>
                ))}
              </div>
              <div hidden={tab !== 'trend'}>
                <HistoryGraph key={month} rows={data} go={go} />
              </div>
              <div hidden={tab !== 'calendar'}>
                <div className="jgrid">
                  {'Mon Tue Wed Thu Fri Sat Sun'.split(' ').map((d) => (
                    <small key={d}>{d}</small>
                  ))}
                  {Array.from({ length: (first.getUTCDay() + 6) % 7 }, (_, i) => (
                    <div key={'b' + i} />
                  ))}
                  {Array.from({ length: end.getUTCDate() }, (_, i) => {
                    let d = day(i + 1),
                      r = rows[d],
                      v = r?.snapshot?.netMtm
                    return (
                      <button
                        key={d}
                        title={d + ' · ' + money(v)}
                        aria-label={d}
                        disabled={d > today}
                        aria-pressed={date === d}
                        className={color(v)}
                        aria-current={d === today ? 'date' : undefined}
                        onClick={() => go(d)}
                      >
                        <span>
                          {i + 1}
                          {r?.notes && <i aria-label="Has notes" />}
                        </span>
                        <b>{r ? compact(v) : ''}</b>
                      </button>
                    )
                  })}
                </div>
                <p>• Notes　 Net uses reconciled days. Fees include all days.</p>
              </div>
              <div hidden={tab !== 'history'}>
                <input
                  type="search"
                  aria-label="Search journal"
                  placeholder="Search saved reviews, setups or dates…"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {query && (
                  <div className="jresults">
                    {matches.length
                      ? matches.map((d) => (
                          <button key={d} onClick={() => go(d)}>
                            {d}　{saved(d).setup || saved(d).notes.slice(0, 36)}
                          </button>
                        ))
                      : 'No matching reviews'}
                  </div>
                )}
                <HistoryRows rows={data} go={go} />
                <p>
                  Latest {Object.keys(rows).length} saved days loaded · 120 maximum. Export includes
                  all loaded days.
                </p>
              </div>
            </section>
            <section key={date}>
              <small>{live ? 'CURRENT SESSION' : 'DAILY REVIEW'}</small>
              <h3>{label(date, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
              <div className="j-pnl">
                <div>
                  Gross P&amp;L
                  <strong className={color(stats?.grossMtm)}>{money(stats?.grossMtm)}</strong>
                </div>
                <div>
                  Net P&amp;L{stats && stats.source !== 'sandbox-ledger' ? ' (est.)' : ''}
                  <strong className={color(stats?.netMtm)}>{money(stats?.netMtm)}</strong>
                </div>
              </div>
              <DayFees stats={stats} />
              {stats?.source === 'sandbox-ledger' ? (
                <p>
                  Sandbox fills · {stats.charges.executedOrders} orders.{' '}
                  {stats.netMtm == null
                    ? 'Net unavailable for carried positions without closing valuations.'
                    : 'Net uses recorded fees.'}
                </p>
              ) : stats ? (
                <p>
                  {stats.wins} wins / {stats.losses} losses　·　
                  {stats.openTrades} open · {stats.closedTrades} closed
                </p>
              ) : (
                <p>No saved trading figures for this day.</p>
              )}
              {field('setup', 'Setup', 'e.g. Opening range breakout')}
              <label>
                Execution
                <select
                  disabled={saving}
                  value={form.focus}
                  onChange={(e) => {
                    edit({ ...form, focus: e.target.value })
                    tell('')
                  }}
                >
                  <option value="">Rate your discipline</option>
                  {['Followed plan', 'Minor deviation', 'Broke rules', 'No trade'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {field('notes', 'Session notes', 'What worked? Where did you hesitate?', true)}
              {field('lesson', 'Next session', 'One rule to carry forward…', true)}
              {live && (
                <details>
                  <summary>Today’s trades ({tradeSessions.length})</summary>
                  {tradeSessions.map((x, i) => (
                    <div className="jrow jtrade" key={i}>
                      {x.symbol} {x.side} {x.isOpen ? '· Open' : ''}
                      <b>{money(x.netPnl ?? x.totalPnl)}</b>
                    </div>
                  ))}
                </details>
              )}
              <div className="jrow jactions">
                <span role="status">
                  {msg || (dirty ? 'Unsaved edits' : live ? 'Save to capture current figures' : '')}
                </span>
                <button className="jsave" disabled={saving || (!dirty && !live)} onClick={save}>
                  {saving ? 'Saving…' : 'Save day'}
                </button>
              </div>
            </section>
          </div>
        </>
      )}
    </dialog>
  )
}
