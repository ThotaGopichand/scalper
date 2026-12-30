import {DayFees,HistoryGraph,HistoryRows,feeSum} from './JournalHistory'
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
  }, [pane])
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
      <style>{JSTYLE}</style>
      <div className="jbar">
        <div>
          <small>SCALPER　/　{String(appMode || brokerName || '').toUpperCase()}　·　IST</small>
          <h2>Trading journal</h2>
        </div>
        <div>
          <button disabled={!rows} onClick={download}>
            Export
          </button>{' '}
          <button aria-label="Close journal" onClick={exit}>
            ✕
          </button>
        </div>
      </div>
      {!rows ? (
        <section>
          {error || 'Loading sessions…'} {error && <button onClick={load}>Retry</button>}
        </section>
      ) : (
        <>
          <nav aria-label="Journal views">
            {['calendar', 'review'].map((x) => (
              <button key={x} aria-pressed={pane === x} onClick={() => view(x)}>
                {x === 'calendar'
                  ? 'Calendar'
                  : 'Review · ' +
                    date.slice(8) +
                    ' ' +
                    label(date, { month: 'short' }) +
                    (dirty ? ' •' : '')}
              </button>
            ))}
          </nav>
          <div className={'jbody ' + pane} key={pane}>
            <section>
              <div className="jrow">
                <h3>{label(day(1), { month: 'long', year: 'numeric' })}</h3>
                <div>
                  <button onClick={() => shift(-1)} aria-label="Previous month">
                    ‹
                  </button>{' '}
                  <button onClick={() => go(today)}>Today</button>{' '}
                  <button
                    disabled={month === today.slice(0, 7)}
                    onClick={() => shift(1)}
                    aria-label="Next month"
                  >
                    ›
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
                  ['Brokerage', feeSum(data,s=>s?.charges?.brokerage)],
                  ['Total charges', feeSum(data)],
                ].map(([t, v], i) => (
                  <div key={t}>
                    {t}
                    <strong className={i === 0 ? color(sum('netMtm')) : ''}>{v}</strong>
                  </div>
                ))}
              </div>
              <HistoryGraph key={month} rows={data} go={go}/>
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
                      onClick={() => go(d)}
                    >
                      <span>
                        {i + 1}
                        {r?.notes ? ' •' : ''}
                      </span>
                      <b>{r ? compact(v) : ''}</b>
                    </button>
                  )
                })}
              </div>
              <p>
                • Notes · Net covers reconciled snapshots only. Fees include all recorded days.
              </p>
              <HistoryRows rows={data} go={go}/>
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
              <p>
                Latest {Object.keys(rows).length} saved days loaded · 120 maximum. Export includes
                all loaded days.
              </p>
            </section>
            <section>
              <small>{live ? 'CURRENT SESSION' : 'DAILY REVIEW'}</small>
              <h3>{label(date, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
              <div className="jrow">
                <span>{live ? 'Current estimated net' : 'Saved estimated net'}</span>
                <h2 className={color(stats?.netMtm)}>{money(stats?.netMtm)}</h2>
              </div>
              <DayFees stats={stats}/>
              {stats?.source==='sandbox-ledger' ? <p>Sandbox fills · {stats.charges.executedOrders} orders · Gross {money(stats.grossMtm)}. {stats.netMtm==null?'Net unavailable for carried positions without closing valuations.':'Net uses recorded fees.'}</p> : stats ? (
                <p>
                  Gross {money(stats.grossMtm)}　·　{stats.wins} wins / {stats.losses} losses　·　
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
              <div className="jrow jactions">
                <span role="status">
                  {msg || (dirty ? 'Unsaved edits' : live ? 'Save to capture current figures' : '')}
                </span>
                <button className="jsave" disabled={saving || (!dirty && !live)} onClick={save}>
                  {saving ? 'Saving…' : 'Save day'}
                </button>
              </div>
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
            </section>
          </div>
        </>
      )}
    </dialog>
  )
}
const JSTYLE = `
#jcal{color-scheme:dark;position:fixed;margin:auto;inset:0;width:min(1080px,96vw);max-height:94dvh;overflow:auto;padding:0;border:1px solid #33424c;border-radius:18px;background:#10171f;color:#e6eef6;font:14px/1.5 "Segoe UI",sans-serif;text-align:left;user-select:text;box-shadow:0 28px 100px #0009}
#jcal::backdrop{background:#030810cc;backdrop-filter:blur(4px)}
#jcal *{box-sizing:border-box}
#jcal .jbar,#jcal .jrow{display:flex;align-items:center;justify-content:space-between;gap:8px}
#jcal .jbar{position:sticky;top:0;z-index:2;padding:16px 24px;border-bottom:1px solid #2b3743;background:#151f29}
#jcal h2,#jcal h3{font-weight:600;letter-spacing:-.03em;margin:0;font-size:24px}
#jcal h3{font-size:20px}
#jcal small{color:#80dcd2;font-size:11px;letter-spacing:.1em;font-weight:600}
#jcal .jbody{display:grid;grid-template-columns:1.55fr 1fr}
#jcal section{min-width:0;padding:22px}
#jcal section+section{background:#151e28;border-left:1px solid #2b3743}
#jcal button,#jcal input,#jcal textarea,#jcal select{font:inherit;color:#e1ebf4;border-radius:8px;background:#1e2a37;border:1px solid #324252;padding:7px 12px}
#jcal button,#jcal summary{cursor:pointer}
#jcal button:disabled{opacity:.35;cursor:default}
#jcal button:hover:enabled,#jcal :focus-visible{outline:2px solid #6bcbbf}
#jcal .jkpi{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:18px 0}
#jcal .jkpi div{background:#192431;padding:10px;color:#a8b9ca;border-radius:9px;font-size:12px}
#jcal strong{display:block;color:white;font-size:16px;overflow-wrap:anywhere}
#jcal .jgrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;font-variant-numeric:tabular-nums}
#jcal .jgrid small{text-align:center;color:#96a8bb;margin-bottom:5px}
#jcal .jgrid button{height:57px;font-size:12px;text-align:left;display:flex;flex-direction:column;justify-content:space-between;padding:6px;background:#18212c;border-color:#273444}
#jcal .gain{color:#62e7ba}
#jcal .loss{color:#ff9297}
#jcal button.gain{background:#12372f}
#jcal button.loss{background:#40232d}
#jcal button[aria-pressed=true]{outline:2px solid #79e0d4;outline-offset:-2px}
#jcal p,#jcal [role=status]{font-size:12px;color:#acbdce;margin:12px 0}
#jcal label{font-size:13px;color:#c3d1df;display:block;margin:12px 0}
#jcal input,#jcal textarea,#jcal select{display:block;width:100%;margin-top:5px;background:#0e161f}
#jcal textarea{min-height:65px;resize:vertical}
#jcal .jsave{background:#72e1c5;color:#092820;font-weight:700;white-space:nowrap}
#jcal .jresults{max-height:130px;overflow:auto}
#jcal .jresults button{display:block;width:100%;text-align:left}
#jcal details{margin-top:12px}
@media(max-width:850px){#jcal .jbody{display:block}#jcal section,#jcal .jbar{position:sticky;top:0;z-index:2;padding:12px}#jcal .jkpi{grid-template-columns:1fr 1fr}#jcal .jgrid button{font-size:10px;padding:3px;height:48px}#jcal .jgrid{gap:3px}}

#jcal{max-width:100vw;width:min(100vw,720px);height:100dvh;max-height:100dvh;border:0;border-radius:0;overscroll-behavior:contain;scroll-padding:135px 0 90px;--bar:calc(76px + env(safe-area-inset-top))}
#jcal .jbar{height:var(--bar);padding:env(safe-area-inset-top) 14px 0;gap:4px}
#jcal h2{font-size:20px}#jcal h3{font-size:17px}
#jcal .jbar small{font-size:9px}
#jcal button{min-width:42px;min-height:44px;touch-action:manipulation;padding:7px 10px}
#jcal nav{display:flex;position:sticky;top:var(--bar);z-index:1;gap:5px;background:#151f29;padding:4px 12px 9px}
#jcal nav button{flex:1;color:#b7cbd5;background:transparent;border:0;font-weight:600}
#jcal nav button[aria-pressed=true]{background:#21433f;color:#91f4d2;outline:0}
#jcal .jbody{display:block;margin:auto;max-width:620px}
#jcal section{padding:12px 14px calc(24px + env(safe-area-inset-bottom));border:0}
#jcal .calendar section+section,#jcal .review section:first-child{display:none}
#jcal .jkpi{margin:10px 0 16px;grid-template-columns:1fr 1fr}
#jcal .jkpi div{padding:8px 12px}
#jcal .jkpi strong{font-size:18px}
#jcal .jgrid{gap:4px}
#jcal .jgrid button{height:clamp(47px,14vw,67px);min-width:0;padding:5px 1px;align-items:center;font-size:12px}
#jcal .jgrid b{font-size:clamp(9px,2.6vw,13px);letter-spacing:-.04em}
#jcal input,#jcal select,#jcal textarea{font-size:16px;min-height:46px}
#jcal textarea{min-height:90px}
#jcal .jactions{position:sticky;bottom:0;background:#151e28;padding:8px 0 calc(8px + env(safe-area-inset-bottom));border-top:1px solid #344151}
#jcal .jsave{min-width:115px}
#jcal .jtrade{overflow-wrap:anywhere;font-size:12px;padding:8px 0}
#jcal summary{padding:12px 0}
@media(max-height:510px){#jcal .jbar,#jcal .jactions{position:static}#jcal nav{top:0}#jcal{scroll-padding-top:62px}}
@media(max-width:360px){#jcal section{padding-inline:8px}#jcal .jbar{padding-inline:8px}#jcal button{padding:5px 7px}#jcal .jgrid{gap:2px}#jcal h2{font-size:17px}}

@media(min-width:900px){
body:not(:has([data-terminal="mobile"])) {
#jcal{width:min(1120px,94vw);height:auto;max-height:94dvh;max-width:1120px;border-radius:18px}
#jcal nav{display:none}
#jcal .jbody{display:grid;max-width:none;grid-template-columns:1.55fr 1fr}
#jcal .calendar section+section,#jcal .review section:first-child{display:block}
#jcal .jkpi{grid-template-columns:repeat(4,1fr)}
#jcal section{padding:20px}
#jcal .jgrid button{height:60px}
}
}
`
