import { studySnapshot, restoreStudies } from '@/lib/scalpStudies'
import { paneOrder, swapPanes, type Pane } from './PaneGrip'
import { parseBookTimestampMs } from '@/lib/scalpingBooks'
import { pictures, type Shot } from '@/lib/capture'
import { useAuthStore } from '@/stores/authStore'
import { deskStore } from '@/lib/deskStore'
import { useState, useEffect, useRef, useMemo, type CSSProperties } from 'react'
import { Shield, Settings2, X, Camera } from 'lucide-react'
import { scalpingApi } from '@/api/scalping'
import { legTriggerId } from '@/hooks/useIndexTrigger'
import { buildTradeSessions, computeSessionScorecard } from '@/lib/scalpingBooks'
import { istDateString, buildJournalSnapshot } from '@/lib/scalpingJournal'
import type { buildScalpingDisplayMtm } from '@/lib/scalpingMtm'
import { SCALP_THEMES, type ScalpThemeId } from '@/lib/scalpingThemes'
import type { ScalpingPositionRow, ScalpingRiskGuardState } from '@/types/scalping'
import {
  analyze,
  breakEven,
  cash,
  pack,
  estimate,
  guard,
  defaultLimits,
  type Limits,
} from '@/lib/desk'
import { Review } from './Review'
import { Journal } from './Journal'
import './desk.css'

type Input = {
  armed: boolean
  strikes: number[]
  chooseStrikes: (str: string) => void
  funds?: number | string | null
  ceStrike: string
  peStrike: string
  ceTick?: { ask?: number; bid?: number }
  peTick?: { ask?: number; bid?: number }
  spotTime?: number | null
  syncStatus: string
  mobile: boolean
  niftyReady: boolean
  appMode: string
  brokerName?: string | null
  displayMtm: ReturnType<typeof buildScalpingDisplayMtm>
  brokerageRate: 0 | 20
  sourcesReady: boolean
  underlying: string
  expiry: string
  spot?: number | null
  positions: ScalpingPositionRow[]
  triggers: { key: string; high?: number | null; low?: number | null }[]
  feed: string
  riskGuard?: ScalpingRiskGuardState | null
  chartTheme: ScalpThemeId
  setChartTheme: (x: ScalpThemeId) => void
  chartTf: string
  setChartTf: (x: string) => void
  lots: number
  setLots: (n: number) => void
  ce?: string
  pe?: string
  cePrice?: number | null
  pePrice?: number | null
  ceSize?: number | null
  peSize?: number | null
  books: () => void
  shield: () => void
}
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    return false
  }
  return true
}
type View = 'Journal' | 'Insights' | 'Risk' | 'Workspace' | 'Session' | ''
const layouts = ['All', 'Index', 'Call', 'Put', 'Stack CE', 'Stack PE']
function useSetting<T>(key: string, fallback: T) {
  const [pair, update] = useState(() => ({ key, value: read(key, fallback) }))
  const value = pair.key === key ? pair.value : read(key, fallback)
  function set(next: T) {
    update({ key, value: next })
    store(key, next)
  }
  useEffect(() => {
    const change = (e: StorageEvent) => {
      if (e.key === key) update({ key, value: read(key, fallback) })
    }
    window.addEventListener('storage', change)
    return () => window.removeEventListener('storage', change)
  }, [key])
  return [value, set] as const
}
export function useDesk(p: Input) {
  const [view, open] = useState<View>(''),
    day = istDateString()
  const user = useAuthStore((s) => s.user?.username)
  const scope = 'desk-v1:' + user + ':' + p.brokerName + ':' + p.appMode
  const [follow, track] = useState(false)
  const [vwap, showVwap] = useSetting('desk-vwap', false)
  const nearest =
    p.spot && p.strikes.length
      ? p.strikes.reduce((a, b) => (Math.abs(b - p.spot!) < Math.abs(a - p.spot!) ? b : a))
      : null
  const flat = p.sourcesReady && p.positions.length === 0 && !p.armed && p.niftyReady
  useEffect(() => {
    if (!flat) {
      if (follow) track(false)
      return
    }
    if (follow && nearest && (String(nearest) !== p.peStrike || String(nearest) !== p.ceStrike))
      p.chooseStrikes(String(nearest))
  }, [flat, follow, nearest, p.peStrike, p.ceStrike])
  const [nifty, niftyOnly] = useSetting('desk-nifty', false)
  const [prompt, setPrompt] = useSetting('desk-show-protection', false)
  const [layout, saveLayout] = useSetting('desk-layout', 'All')
  // Chain selections keep the premium slot in place without overwriting preset orders.
  const [preview, setPreview] = useState<{ layout: string; order: Pane[] } | null>(null)
  function setLayout(next: string) {
    setPreview(null)
    saveLayout(next)
  }
  const [savedOrder, setOrder] = useSetting<Pane[]>('desk-chart-order.' + layout, [])
  const order = preview?.layout === layout ? preview.order : paneOrder(layout, savedOrder)
  function showOption(side: 'CE' | 'PE') {
    if (order.length !== 2 || order.includes(side)) return
    const next = layout.startsWith('Stack') ? 'Stack ' + side : side === 'CE' ? 'Call' : 'Put'
    setPreview({ layout: next, order: order.map((p) => (p === 'INDEX' ? p : side)) })
    saveLayout(next)
  }
  function swap(a: Pane, b: Pane) {
    setPreview(null)
    setOrder(swapPanes(order, a, b))
  }
  const [savedRatio, resize] = useSetting('desk-mobile-percent', 50)
  const ratio =
    Number.isFinite(savedRatio) && savedRatio >= 35 && savedRatio <= 65 ? savedRatio : 50
  const [limits, limit] = useSetting<Limits>(scope + ':limits', defaultLimits)
  const [auto, setAuto] = useSetting(scope + ':archive', true)
  const [beLine, setLine] = useSetting('desk-net-line', true)
  const [snapshots, enable] = useSetting(scope + ':images', false)
  const [events, record] = useState<{ time: string; label: string }[]>([])
  const stateRef = useRef('')
  const state =
    [
      ...p.positions.map(
        (r) =>
          r.symbol +
          ' × ' +
          r.netQty +
          ' · Premium SL ' +
          (r.sl ?? '—') +
          ' / TP ' +
          (r.target ?? '—')
      ),
      ...p.triggers.map((t) => t.key + ' · Index ' + (t.low ?? '—') + ' – ' + (t.high ?? '—')),
    ].join(' · ') || 'Flat'
  useEffect(() => {
    if (!p.sourcesReady) return
    if (stateRef.current === state) return
    stateRef.current = state
    record((prev) =>
      [
        {
          time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
          label: state,
        },
        ...prev,
      ].slice(0, 60)
    )
  }, [state, p.sourcesReady])
  const [detail, archive] = useState('Waiting for completed trades')
  const [notice, status] = useState('Waiting for fills')
  const { netMtm, displayPositionRows, scopedTrades } = p.displayMtm
  const net = netMtm.netMtm,
    fees = netMtm.charges
  const sessions = useMemo(
    () =>
      buildTradeSessions(scopedTrades, displayPositionRows, { brokeragePerOrder: p.brokerageRate }),
    [scopedTrades, displayPositionRows, p.brokerageRate]
  )
  const score = computeSessionScorecard(sessions)
  const rounds = sessions.map(pack)
  const closed = rounds.filter((x) => !x.open)
  const analysis = useMemo(() => analyze(closed), [JSON.stringify(closed)])
  const peakKey = scope + ':peak:' + day
  const high = useRef({ key: peakKey, value: read(peakKey, 0) })
  if (high.current.key !== peakKey) high.current = { key: peakKey, value: read(peakKey, 0) }
  const peak = Math.max(high.current.value, net ?? 0)
  useEffect(() => {
    if (peak > high.current.value) {
      high.current.value = peak
      store(peakKey, peak)
    }
  }, [peak, peakKey])
  const snapshot = {
    ...buildJournalSnapshot({ netMtm, tradeSessions: sessions, scorecard: score }),
    rounds: rounds.slice(0, 35),
    peak,
  }
  const sig = JSON.stringify([
    day,
    scope,
    fees?.executedOrders,
    closed.length,
    p.positions.map((x) => [x.symbol, x.netQty]),
    fees?.totalTurnover,
    p.brokerageRate,
  ])
  const latest = useRef(snapshot)
  latest.current = snapshot
  const tradesRef = useRef(sessions)
  tradesRef.current = sessions
  const captured = useRef<string | null>(null)
  const captureKey = scope + ':' + day + ':' + (fees?.executedOrders ?? 0)
  useEffect(() => {
    if (!p.sourcesReady || !fees) return
    if (
      snapshots &&
      p.sourcesReady &&
      captured.current !== null &&
      captured.current !== captureKey &&
      fees?.executedOrders
    ) {
      const label =
        (sessions[0]?.symbol || p.underlying) + ' · ' + fees.executedOrders + ' executions'
      void pictures(scope, label, p.spot).catch(() => archive('Local capture failed'))
    }
    if (p.sourcesReady) captured.current = captureKey
  }, [captureKey, snapshots, p.sourcesReady, scope])
  const previous = useRef<number | null>(null)
  useEffect(() => {
    if (!p.sourcesReady) return
    if (
      prompt &&
      previous.current != null &&
      p.positions.length > previous.current &&
      !document.querySelector('dialog[open],[role=dialog]')
    )
      p.shield()
    previous.current = p.positions.length
  }, [prompt, p.positions.length, p.sourcesReady])

  const valid = p.sourcesReady && net != null && closed.length > 0 && fees != null
  useEffect(() => {
    if (!valid || !auto) return
    let stop = false
    const timer = setTimeout(async () => {
      if (day !== istDateString()) return
      const value = tradesRef.current
        .filter((t) => !t.isOpen && t.netPnl != null && t.charges && t.fills.length)
        .map((t) => ({
          ...pack(t),
          rate: p.brokerageRate,
          fills: t.fills.map((f) => ({
            action: f.action,
            qty: f.quantity,
            price: f.average_price,
            time: f.timestamp,
          })),
        }))
      if (!value.length) return
      try {
        const result = await deskStore<{ count: number }>(p.appMode, 'write', { date: day, value })
        if (!stop) archive(result.count + ' trades archived')
      } catch {
        if (!stop) archive('Detail sync unavailable · daily summary retained separately')
      }
    }, 1000)
    const id = setTimeout(async () => {
      try {
        const r = await scalpingApi.getJournal(1)
        if (stop || day !== istDateString()) return
        if (r.status !== 'success') throw Error()
        const last = r.data.find((d) => d.date === day)?.snapshot
        const data = latest.current
        if (
          last &&
          (last.closedTrades > data.closedTrades ||
            (last.charges?.executedOrders ?? 0) > (data.charges?.executedOrders ?? 0))
        ) {
          status('Newer record on server')
          return
        }
        if (
          last?.charges &&
          data.charges &&
          last.charges.executedOrders === data.charges.executedOrders &&
          last.closedTrades === data.closedTrades &&
          last.charges.brokeragePerOrder !== data.charges.brokeragePerOrder
        ) {
          status('Different brokerage saved · review manually')
          return
        }
        const saved = await scalpingApi.saveJournal({ date: day, snapshot: data })
        if (!stop)
          status(saved.status === 'success' ? 'Saved to journal' : 'Save failed · retry in journal')
      } catch {
        if (!stop) status('Save failed · retry in journal')
      }
    }, 1800)
    return () => {
      stop = true
      clearTimeout(id)
      clearTimeout(timer)
    }
  }, [sig, valid, auto, day])
  const validate = useRef<(s: string, n: number) => string>(() => '')
  validate.current = (symbol, size) => {
    if (
      p.positions.some(
        (r) => r.symbol === symbol && r.netQty < 0 && p.lots * size <= Math.abs(r.netQty)
      )
    )
      return ''
    const hhmm = new Date(Date.now() + 19800000).toISOString().slice(11, 16)
    if ((limits.from && hhmm < limits.from) || (limits.until && hhmm >= limits.until))
      return 'Outside local entry window (IST)'
    const last = closed.find((t) => t.end)
    if (
      limits.cooldown &&
      last &&
      last.net != null &&
      last.net < 0 &&
      Date.now() - parseBookTimestampMs(last.end) < limits.cooldown * 60000
    )
      return 'Loss cooldown active'
    const price = symbol === p.ce ? p.cePrice : symbol === p.pe ? p.pePrice : null
    return guard(
      limits,
      sessions.length,
      net,
      peak,
      analysis.streak,
      p.lots,
      price && size ? price * size * p.lots : null
    )
  }
  const needs = p.positions.some(
    (r) =>
      !p.triggers.some(
        (t) =>
          t.key === legTriggerId(r.symbol, r.exchange, r.product) &&
          (t.high != null || t.low != null)
      )
  )
  const uncertain = p.syncStatus !== 'confirmed' || p.feed === 'Offline'
  const partial = p.triggers.some((t) => (t.high == null) !== (t.low == null))
  const spotButton =
    p.positions.length > 0 ? (
      <button
        type="button"
        className={
          'dx-shield ' +
          (p.syncStatus === 'error' ? 'dx-error' : needs || partial || uncertain ? 'dx-warn' : '')
        }
        aria-label="Spot SL/TP"
        onClick={p.shield}
      >
        <Shield size={16} />
        {p.syncStatus === 'error'
          ? '!'
          : p.syncStatus === 'pending'
            ? '…'
            : needs
              ? '+'
              : uncertain
                ? '?'
                : p.triggers.length}
      </button>
    ) : null
  function be(symbol?: string) {
    const r = p.positions.find((t) => t.symbol === symbol && t.exchange === 'NFO')
    return r && beLine ? breakEven(r.symbol, r.netQty, r.avgPrice, p.brokerageRate) : undefined
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('[role=dialog],dialog[open]')
      ) {
        e.preventDefault()
        open('Workspace')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const style = {
    '--index-share': String(ratio),
    '--option-share': String(100 - ratio),
    '--desk-bg': SCALP_THEMES.find((t) => t.id === p.chartTheme)?.background,
  } as CSSProperties
  return {
    p,
    scope,
    events,
    vwap,
    showVwap,
    nearest,
    flat,
    follow,
    track,
    snapshots,
    enable,
    detail,
    prompt,
    setPrompt,
    nifty,
    niftyOnly,
    net,
    fees: p.displayMtm.executionCharges,
    peak,
    view,
    open,
    layout,
    setLayout,
    order,
    swap,
    showOption,
    resetOrder: () => {
      setPreview(null)
      setOrder([])
    },
    ratio,
    resize,
    limits,
    limit,
    analysis,
    validate,
    auto,
    setAuto,
    beLine,
    setLine,
    notice,
    spotButton,
    sessions,
    snapshot,
    be,
    style,
  }
}
type Model = ReturnType<typeof useDesk>
function useStaleQuote(spotTime: Input['spotTime']) {
  const [now, clock] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => clock(Date.now()), 2000)
    return () => clearInterval(id)
  }, [])
  return Boolean(spotTime) && now - Number(spotTime) > 5000
}

export function DesktopTools({ desk: d }: { desk: Model }) {
  const stale = useStaleQuote(d.p.spotTime)
  return (
    <>
      {d.spotButton}
      <button
        type="button"
        className="dx-tools"
        aria-label="Workspace"
        title="Workspace · Ctrl K"
        onClick={() => d.open('Workspace')}
      >
        <Settings2 size={16} />
        {stale || d.limits.locked ? (
          <strong role="status">
            {[stale && 'STALE', d.limits.locked && 'LOCKED'].filter(Boolean).join(' · ')}
          </strong>
        ) : (
          <span>Workspace</span>
        )}
      </button>
    </>
  )
}

function MobileWarning({ desk: d }: { desk: Model }) {
  const stale = useStaleQuote(d.p.spotTime)
  if (!stale && !d.limits.locked && d.p.appMode !== 'analyzer') return null
  return (
    <div className="dx-mobile-warning">
      {d.p.appMode === 'analyzer' ? 'SANDBOX  ' : ''}
      {stale ? 'STALE QUOTE  ' : ''}
      {d.limits.locked ? 'DIRECT BUYS LOCKED' : ''}
    </div>
  )
}

export function Desk({ desk: d }: { desk: Model }) {
  const { p, view, open } = d
  const close = () => open('')
  return (
    <>
      {p.mobile && <MobileWarning desk={d} />}
      {view === 'Journal' ? (
        <Journal
          key={p.appMode}
          snapshot={d.snapshot}
          tradeSessions={d.sessions}
          appMode={p.appMode}
          close={close}
        />
      ) : (
        view && <Panel d={d} key={view} />
      )}
    </>
  )
}
const names = {
  cooldown: 'Cooldown after a loss (min)',
  trades: 'Trades per day',
  loss: 'Daily net loss ₹',
  drawdown: 'Drop from peak ₹',
  streak: 'Losing trades in a row',
  lots: 'Lots per entry',
  capital: 'Premium per order ₹',
}
function Panel({ d }: { d: Model }) {
  const { p, open, view, limits, limit } = d,
    ref = useRef<HTMLDialogElement>(null)
  const [clock, time] = useState(Date.now())
  useEffect(() => {
    if (view !== 'Session') return
    const id = setInterval(() => time(Date.now()), 1000)
    return () => clearInterval(id)
  }, [view])
  const [shots, show] = useState<Shot[]>([])
  useEffect(() => {
    if (view === 'Session')
      void pictures(d.scope)
        .then(show)
        .catch(() => {})
  }, [view, d.scope])
  const [find, search] = useState('')
  const [message, say] = useState('')
  const [profile, choose] = useState('Daily')
  async function sync(save: boolean) {
    try {
      const tf = p.chartTf
      if (save) {
        const drawings = Object.fromEntries(
          Object.keys(localStorage)
            .filter((k) => /^oa-scalp-drawings:(NSE_INDEX|NFO):NIFTY[0-9A-Z]*:(1m|5m|15m)$/.test(k))
            .map((k) => [k, localStorage.getItem(k)])
        )
        await deskStore(p.appMode, 'profile', {
          key: profile,
          value: {
            theme: p.chartTheme,
            tf,
            layout: d.layout,
            ratio: d.ratio,
            be: d.beLine,
            studies: studySnapshot(),
            drawings,
          },
        })
        say('Saved ' + profile + ' to this account.')
      } else {
        const cfg = await deskStore<{
          theme: ScalpThemeId
          tf: string
          layout: string
          ratio: number
          be: boolean
          studies?: ReturnType<typeof studySnapshot>
          drawings: Record<string, string>
        } | null>(p.appMode, 'apply', { key: profile })
        if (!cfg) return say('No saved profile in this mode.')
        if (
          !SCALP_THEMES.some((t) => t.id === cfg.theme) ||
          !['1m', '3m', '5m', '15m'].includes(cfg.tf) ||
          !layouts.includes(cfg.layout) ||
          !(cfg.ratio >= 28 && cfg.ratio <= 74)
        )
          throw Error()
        restoreStudies(cfg.studies)
        p.setChartTheme(cfg.theme)
        p.setChartTf(cfg.tf)
        d.setLayout(cfg.layout)
        d.resize(cfg.ratio)
        d.setLine(!!cfg.be)
        let count = 0
        for (const [k, v] of Object.entries(cfg.drawings || {})) {
          if (
            /^oa-scalp-drawings:(NSE_INDEX|NFO):NIFTY[0-9A-Z]*:(1m|5m|15m)$/.test(k) &&
            !localStorage.getItem(k) &&
            typeof v === 'string' &&
            JSON.parse(v)
          ) {
            localStorage.setItem(k, v)
            count++
          }
        }
        say(
          'Profile applied. ' +
            count +
            ' new drawing sets for next chart load. Existing local drawings kept.'
        )
      }
    } catch {
      say('Could not sync. Check your session and profile size (100 KB limit).')
    }
  }
  useEffect(() => {
    let el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  function saveImage() {
    const charts = Array.from(
      document.querySelectorAll<HTMLCanvasElement>('[data-terminal] main canvas')
    ).filter((x) => x.clientWidth && x.clientHeight)
    const frame = document.querySelector('[data-terminal] main')?.getBoundingClientRect()
    if (!frame || !charts.length) return say('No visible charts to capture.')
    const image = document.createElement('canvas')
    image.width = frame.width * 2
    image.height = frame.height * 2
    const ctx = image.getContext('2d')!
    ctx.scale(2, 2)
    ctx.fillStyle = '#101822'
    ctx.fillRect(0, 0, frame.width, frame.height)
    try {
      for (const c of charts) {
        const r = c.getBoundingClientRect()
        ctx.drawImage(c, r.left - frame.left, r.top - frame.top, r.width, r.height)
      }
      let a = document.createElement('a')
      a.download = 'scalper-' + Date.now() + '.png'
      a.href = image.toDataURL()
      a.click()
    } catch {
      say('Chart capture unavailable.')
    }
  }
  return (
    <dialog data-desk-modal="" ref={ref} onCancel={() => open('')} className="dx-dialog">
      <header>
        <div>
          <small>
            {p.underlying} / {p.appMode === 'analyzer' ? 'SANDBOX' : 'LIVE'} · IST
          </small>
          <h2>{view}</h2>
        </div>
        <button aria-label="Close" onClick={() => open('')}>
          <X size={20} />
        </button>
      </header>
      {view !== 'Workspace' && (
        <nav aria-label="Workspace sections" className="focus-nav">
          {(['Session', 'Insights', 'Risk', 'Workspace'] as const).map((v) => (
            <button key={v} aria-current={v === view ? 'page' : undefined} onClick={() => open(v)}>
              {v}
            </button>
          ))}
        </nav>
      )}
      <div className="dx-content" data-section={view}>
        {view === 'Insights' && (
          <Review
            mode={p.appMode}
            today={d.sessions.map((t) => ({
              ...pack(t),
              fills: t.fills.map((f) => ({
                action: f.action,
                qty: f.quantity,
                price: f.average_price,
                time: f.timestamp,
              })),
            }))}
            rate={p.brokerageRate}
            symbol={p.ce || p.pe}
          />
        )}
        {view === 'Session' && (
          <>
            <div className="dx-hero">
              <small>Estimated net P&L</small>
              <h2>{cash(d.net)}</h2>
              {p.displayMtm.partialNet && (
                <p>
                  Partial net (est.) {cash(p.displayMtm.partialNet.amount)}. Excludes unmatched
                  contracts and their fees — {p.displayMtm.partialNet.excluded.join(', ')}.
                </p>
              )}
              <p>
                {p.feed} · {p.brokerName} · {p.sourcesReady ? 'Books ready' : 'Waiting for books'}
              </p>
            </div>
            <div className="dx-stats">
              {Object.entries({
                Gross: p.displayMtm.netMtm.grossMtm,
                'Peak observed': d.peak,
                'From peak': d.net == null ? null : d.net - d.peak,
                Brokerage: d.fees?.brokerage,
                STT: d.fees?.stt,
                'Exchange & SEBI': d.fees?.exchangeAndSebi,
                GST: d.fees?.gst,
                Stamp: d.fees?.stampDuty,
                'Total charges': d.fees?.totalCharges,
              }).map(([k, v]) => (
                <div key={k}>
                  {k}
                  <b>{cash(v)}</b>
                </div>
              ))}
            </div>
            <div className="dx-row">
              Spot · {cash(p.spot)}
              <b className={!p.spotTime || clock - p.spotTime > 5000 ? 'bad' : 'good'}>
                {p.spotTime
                  ? Math.max(0, Math.floor((clock - p.spotTime) / 1000)) + 's since update'
                  : 'No timestamp'}
              </b>
            </div>
            {(
              [
                ['PE', p.peTick, p.peStrike],
                ['CE', p.ceTick, p.ceStrike],
              ] as const
            ).map(([name, t, strike]) => (
              <div key={name} className="dx-row">
                {strike} {name} ·{' '}
                {p.spot && strike ? (Number(strike) - p.spot).toFixed(1) + ' vs spot' : ''}
                <b>Spread {t?.ask && t?.bid ? cash(t.ask - t.bid) : '—'}</b>
              </div>
            ))}
            <h3>Entry preview · {p.lots} lots</h3>
            <p>
              Available cash {cash(p.funds != null ? Number(p.funds) : null)} · Nearest listed
              strike {d.nearest ?? '—'}
            </p>
            {(
              [
                [p.pe, p.pePrice, p.peSize],
                [p.ce, p.cePrice, p.ceSize],
              ] as const
            ).map(([sym, v, size]) =>
              sym && v && size ? (
                <div key={sym} className="dx-card">
                  {sym}
                  <b>{cash(v * size * p.lots)}</b>
                  <p>
                    {p.funds != null && Number.isFinite(Number(p.funds)) && (
                      <>
                        {Math.max(0, Math.floor(Number(p.funds) / (size * v)))} lots before fees ·{' '}
                      </>
                    )}
                    At the same exit price · Estimated round trip{' '}
                    {cash(estimate(sym, size * p.lots, v, v, p.brokerageRate))} · Break even{' '}
                    {cash(breakEven(sym, size * p.lots, v, p.brokerageRate))}
                  </p>
                </div>
              ) : null
            )}
            <h3>Open positions</h3>
            {!p.positions.length && <p>No open positions.</p>}
            {p.positions.map((r) => (
              <div className="dx-card" key={r.symbol + r.product}>
                {r.symbol} · {r.netQty} units<b>{cash(r.unrealizedPnl)}</b>
                <p>
                  Avg {cash(r.avgPrice)} · Last {cash(r.ltp)} · Premium SL {cash(r.sl)} · TP{' '}
                  {cash(r.target)} · Est. BE {cash(d.be(r.symbol))}
                </p>
              </div>
            ))}
            <button
              onClick={() => {
                open('')
                p.books()
              }}
            >
              Open books
            </button>{' '}
            <button
              disabled={!p.positions.length}
              onClick={() => {
                open('')
                p.shield()
              }}
            >
              Index SL/TP
            </button>
            <h3>Index triggers · {p.syncStatus}</h3>
            {p.triggers.map((x) => (
              <p key={x.key}>
                {x.key} · Upper {cash(x.high)} · Lower {cash(x.low)}
              </p>
            ))}
            <details>
              <summary>Position & rule changes</summary>
              <p>Observed in this tab · IST · Confirm server status before relying on a trigger.</p>
              {d.events.map((event, i) => (
                <div key={i} className="dx-card">
                  {event.time} · {event.label}
                </div>
              ))}
            </details>
            <h3>Local chart timeline</h3>
            {!shots.length && (
              <p>Enable execution screenshots in Workspace to record charts on this device.</p>
            )}
            {shots.map((s) => (
              <details key={s.key}>
                <summary>
                  {new Date(s.time).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} ·{' '}
                  {s.label}
                </summary>
                <p>Observed spot {cash(s.spot)}</p>
                <img src={s.image} alt={s.label} />
              </details>
            ))}
            <h3>Archive</h3>
            <p>
              {d.auto ? d.notice + ' · ' + d.detail : 'Manual save only'} ·{' '}
              {d.snapshot.closedTrades} closed · {p.brokerageRate} ₹ per order.
            </p>
          </>
        )}
        {view === 'Risk' && (
          <>
            <div className="dx-hero">
              <small>Server risk guard</small>
              <h2>{cash(p.riskGuard?.daily_pnl)}</h2>
              <p>
                Daily limit {cash(p.riskGuard?.daily_loss_limit)} · Loss streak{' '}
                {p.riskGuard?.consecutive_losses ?? '—'}
              </p>
            </div>
            <h3>Local entry controls</h3>
            <p>
              Applies to direct option buys from this browser, including shortcuts. Exits stay
              available. Existing server triggers and other devices are independent. Zero disables a
              limit. Changes apply immediately.
            </p>
            <button
              className={limits.locked ? 'bad' : ''}
              onClick={() => limit({ ...limits, locked: !limits.locked })}
            >
              {limits.locked ? 'Unlock direct buys' : 'Lock direct buys'}
            </button>
            {Object.entries(names).map(([k, label]) => (
              <label className="dx-row" key={k}>
                {label}
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={limits[k as keyof typeof names] || ''}
                  placeholder="Off"
                  onChange={(e) =>
                    limit({
                      ...limits,
                      [k]: Math.min(1e9, Math.max(0, Math.floor(+e.target.value))),
                    })
                  }
                />
              </label>
            ))}
            <label className="dx-row">
              Start buying · IST
              <input
                type="time"
                value={limits.from || ''}
                onChange={(e) => limit({ ...limits, from: e.target.value })}
              />
            </label>
            <label className="dx-row">
              Stop buying · IST
              <input
                type="time"
                value={limits.until || ''}
                onChange={(e) => limit({ ...limits, until: e.target.value })}
              />
            </label>
            <p>
              Observed peak {cash(d.peak)} · Completed losses in a row {d.analysis.streak}. Peak
              tracks this browser while open.
            </p>
          </>
        )}
        {view === 'Workspace' && (
          <>
            <input
              className="dx-search"
              type="search"
              placeholder="Find a command or workspace…"
              aria-label="Find command"
              value={find}
              onChange={(e) => search(e.target.value)}
            />
            <div className="dx-chips">
              {(['Session', 'Journal', 'Insights', 'Risk'] as const)
                .filter((x) => x.toLowerCase().includes(find.trim().toLowerCase()))
                .map((x) => (
                  <button key={x} onClick={() => open(x)}>
                    {x}
                  </button>
                ))}
              {['Books', 'Index SL/TP']
                .filter((x) => x.toLowerCase().includes(find.trim().toLowerCase()))
                .map((x) => (
                  <button
                    key={x}
                    disabled={x !== 'Books' && !p.positions.length}
                    onClick={() => {
                      open('')
                      if (x === 'Books') p.books()
                      else p.shield()
                    }}
                  >
                    {x}
                  </button>
                ))}
            </div>
            <h3>Workspace profiles</h3>
            <div className="dx-chips">
              <select aria-label="Profile" value={profile} onChange={(e) => choose(e.target.value)}>
                {['Daily', 'Expiry', 'Study'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <button onClick={() => sync(true)}>Save profile</button>
              <button onClick={() => sync(false)}>Load</button>
            </div>
            <p role="status">
              {message ||
                'Sync chart layout, palette, timeframe and NIFTY drawings across your devices. Order and risk settings stay local.'}
            </p>
            <label className="dx-row">
              NIFTY-only controls
              <input
                disabled={!p.niftyReady && !d.nifty}
                type="checkbox"
                checked={d.nifty}
                onChange={(e) => d.niftyOnly(e.target.checked)}
              />
            </label>
            <label className="dx-row">
              Open index protection after a new leg
              <input
                type="checkbox"
                checked={d.prompt}
                onChange={(e) => d.setPrompt(e.target.checked)}
              />
            </label>
            <h3>Charts</h3>
            {p.mobile ? (
              <div className="dx-row">
                <label className="flex-1">
                  Index height · {d.ratio}%
                  <input
                    type="range"
                    min="35"
                    max="65"
                    value={d.ratio}
                    onChange={(e) => d.resize(+e.target.value)}
                  />
                </label>
                <button type="button" onClick={() => d.resize(50)}>
                  50 / 50
                </button>
              </div>
            ) : (
              <div className="dx-chips">
                {layouts.map((x) => (
                  <button key={x} aria-pressed={d.layout === x} onClick={() => d.setLayout(x)}>
                    {x}
                  </button>
                ))}
                {d.order.length > 1 && <button onClick={d.resetOrder}>Reset chart order</button>}
                <p>
                  Drag the dotted handle in a chart header onto another chart to swap. Order is
                  saved in this browser for each layout.
                </p>
              </div>
            )}
            <div className="dx-chips">
              {['1m', '3m', '5m', '15m'].map((x) => (
                <button key={x} aria-pressed={p.chartTf === x} onClick={() => p.setChartTf(x)}>
                  {x}
                </button>
              ))}
            </div>
            <h3>Palette</h3>
            <div className="dx-chips">
              {SCALP_THEMES.map((t) => (
                <button
                  key={t.id}
                  aria-pressed={p.chartTheme === t.id}
                  onClick={() => p.setChartTheme(t.id)}
                >
                  <i style={{ background: t.upColor }} />
                  {t.name}
                </button>
              ))}
            </div>
            <label className="dx-row">
              Premium VWAP · session estimate
              <input
                type="checkbox"
                checked={d.vwap}
                onChange={(e) => d.showVwap(e.target.checked)}
              />
            </label>
            <label className="dx-row">
              Follow ATM · {d.nearest ?? '—'}
              <input
                disabled={!d.flat || !d.nearest}
                type="checkbox"
                checked={d.follow}
                onChange={(e) => d.track(e.target.checked)}
              />
            </label>
            <p>
              Only while flat and disarmed on NIFTY. Arming or opening a position stops tracking.
              Manual selection is the default.
            </p>
            <h3>Quick size · Lots</h3>
            <div className="dx-chips">
              {[1, 2, 3, 5, 10].map((x) => (
                <button key={x} aria-pressed={p.lots === x} onClick={() => p.setLots(x)}>
                  {x}
                </button>
              ))}
            </div>
            <label className="dx-row">
              Show estimated break-even line
              <input
                type="checkbox"
                checked={d.beLine}
                onChange={(e) => d.setLine(e.target.checked)}
              />
            </label>
            <label className="dx-row">
              Archive completed trades
              <input
                type="checkbox"
                checked={d.auto}
                onChange={(e) => d.setAuto(e.target.checked)}
              />
            </label>
            <p>
              Uses the authenticated journal while this terminal is open. Daily totals include all
              trades. Up to 35 sessions appear in the calendar snapshot. Insights loads separate
              completed trade records. Notes stay separate.
            </p>
            <label className="dx-row">
              Local execution screenshots · last 24
              <input
                type="checkbox"
                checked={d.snapshots}
                onChange={(e) => d.enable(e.target.checked)}
              />
            </label>
            <button onClick={saveImage}>
              <Camera size={16} /> Save chart PNG
            </button>
          </>
        )}
      </div>
    </dialog>
  )
}
