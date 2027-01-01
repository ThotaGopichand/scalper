import { scalpingApi } from '@/api/scalping'
import { useEffect, useRef, useState } from 'react'
import {
  colors,
  initialStudies,
  istTime,
  loadStudies,
  ranges,
  wallMinute,
  pickedRange,
  saveStudies,
  scopes,
  type Scope,
  type Studies,
  type StudyLayer,
  type StudyBar,
  type FixedEdge,
} from '@/lib/scalpStudies'
import './studies.css'

// 1m charts normally hold only one session. Find the preceding trading
// date in the multi-day feed, then request that date at the chart resolution.
export async function previousBars(
  symbol: string,
  exchange: string,
  interval: string,
  session: number
) {
  const history = await scalpingApi.getHistory(symbol, exchange, '5m')
  const dayStart = session * 86400
  let last = 0
  for (const b of history.candles || []) if (b.time < dayStart && b.time > last) last = b.time
  if (!last) return []
  const date = new Date(last * 1000).toISOString().slice(0, 10)
  const result = await scalpingApi.getHistory(symbol, exchange, interval, date)
  return (result.candles || []).filter(
    (b) =>
      Math.floor(b.time / 86400) === Math.floor(last / 86400) &&
      b.low > 0 &&
      b.high >= b.low &&
      Number.isFinite(b.high)
  )
}

export function StudyControls({
  symbol,
  exchange,
  interval,
  scope,
  layer,
  bars,
}: {
  symbol: string
  exchange: string
  interval: string
  scope: Scope
  layer: StudyLayer
  bars: { current: StudyBar[] }
}) {
  const [open, show] = useState(false)
  const [active, set] = useState(() => loadStudies(scope))
  useEffect(() => {
    let disposed = false,
      requested = -1
    layer.setPrevious([])
    layer.onMissingSession = (session) => {
      if (requested === session || !['1m', '3m'].includes(interval)) return
      requested = session
      void previousBars(symbol, exchange, interval, session)
        .then((data) => {
          if (!disposed && session === requested) layer.setPrevious(data)
        })
        .catch(() => {
          requested = -1
        })
    }
    function sync() {
      const v = loadStudies(scope)
      set(v)
      layer.configure(v, scope === 'Spot', bars.current)
    }
    sync()
    window.addEventListener('scalper-studies', sync)
    return () => {
      disposed = true
      layer.onMissingSession = undefined
      window.removeEventListener('scalper-studies', sync)
    }
  }, [scope, bars, layer, symbol, exchange, interval])
  const on = active.range !== 'Off' || active.lines.some((l) => l.enabled)
  return (
    <>
      <button
        type="button"
        className="study-open"
        aria-label={'Indicators · ' + scope}
        aria-haspopup="dialog"
        data-active={on}
        onClick={() => show(true)}
      >
        ƒx{active.range !== 'Off' && <small>{scope === 'Spot' ? 'TPO' : 'VP'}</small>}
      </button>
      {!open && active.range === 'Fixed' && (
        <FixedHandles
          key={[symbol, exchange, interval, active.from, active.to].join(':')}
          layer={layer}
          active={active}
          scope={scope}
        />
      )}
      {open && (
        <Editor
          key={[symbol, exchange, interval].join(':')}
          layer={layer}
          scope={scope}
          initial={active}
          close={() => show(false)}
        />
      )}
    </>
  )
}

function FixedHandles({
  layer,
  active,
  scope,
}: {
  layer: StudyLayer
  active: Studies
  scope: Scope
}) {
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<{
    id: number
    edge: FixedEdge
    start: [number, number]
    x: number
    scale: number
    value?: string
  } | null>(null)
  const [label, display] = useState('')
  const [failed, fail] = useState(false)

  function stop(commit: boolean) {
    const d = drag.current
    if (!d) return
    drag.current = null
    layer.endDrag()
    const el = root.current
    if (el) {
      delete el.dataset.deskModal
      if (el.hasPointerCapture(d.id)) el.releasePointerCapture(d.id)
    }
    display('')
    if (commit && d.value && d.value !== active[d.edge]) {
      try {
        saveStudies(scope, { ...active, [d.edge]: d.value })
      } catch {
        fail(true)
      }
    }
  }

  useEffect(() => {
    const el = root.current!
    const handles = el.querySelectorAll('button')
    layer.onHandles = (left, right, width, height) => {
      handles.forEach((handle, i) => {
        const x = i ? right : left
        const y = Math.round(height * 0.3) + (i && right - left < 44 ? 44 : 0)
        const visible = x >= 0 && x <= width && height > 0
        const pos = 'translate(' + Math.round(x) + 'px,' + y + 'px) translate(-50%,-50%)'
        if (handle.style.visibility !== (visible ? 'visible' : 'hidden'))
          handle.style.visibility = visible ? 'visible' : 'hidden'
        if (visible && handle.style.transform !== pos) handle.style.transform = pos
      })
    }
    layer.refreshHandles()
    function cancel() {
      if (!drag.current) return
      drag.current = null
      delete el.dataset.deskModal
      layer.endDrag()
      display('')
    }
    function key(e: KeyboardEvent) {
      if (!drag.current) return
      e.stopPropagation()
      e.preventDefault()
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
      layer.onHandles = undefined
      layer.endDrag()
    }
  }, [layer])

  function move(e: React.PointerEvent) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    e.stopPropagation()
    const value = layer.moveEdge(d.start, d.edge, (e.clientX - d.x) * d.scale)
    if (value) {
      d.value = value
      display((d.edge === 'from' ? 'Start · ' : 'End · ') + value.replace('T', ' ') + ' IST')
    }
  }
  return (
    <div
      className="study-edges"
      ref={root}
      onPointerMove={move}
      onPointerUp={(e) => {
        if (drag.current?.id === e.pointerId) {
          move(e)
          stop(true)
        }
      }}
      onPointerCancel={(e) => {
        if (drag.current?.id === e.pointerId) stop(false)
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id === e.pointerId) stop(false)
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {(['from', 'to'] as const).map((edge) => (
        <button
          key={edge}
          type="button"
          aria-label={'Drag profile ' + (edge === 'from' ? 'start' : 'end')}
          title="Drag to adjust fixed range"
          onPointerDown={(e) => {
            const el = root.current!,
              start = layer.getFixedRange()
            if (!start || drag.current || !e.isPrimary || e.button !== 0) return
            e.preventDefault()
            e.stopPropagation()
            fail(false)
            el.dataset.deskModal = ''
            el.setPointerCapture(e.pointerId)
            drag.current = {
              id: e.pointerId,
              edge,
              start,
              x: e.clientX,
              scale: el.clientWidth / el.getBoundingClientRect().width,
            }
            move(e)
          }}
        >
          <span aria-hidden="true">Ⅱ</span>
        </button>
      ))}
      {(label || failed) && <output>{failed ? 'Could not save range' : label}</output>}
    </div>
  )
}

function RangePicker({
  layer,
  finish,
  cancel,
}: {
  layer: StudyLayer
  finish: (a: number, b: number) => void
  cancel: () => void
}) {
  const [first, anchor] = useState<number>()
  const [cursor, hover] = useState<number>()
  const [hint, warn] = useState('')
  const surface = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [cancel])
  useEffect(() => () => layer.previewRange(), [layer])
  useEffect(() => layer.previewRange({ first, cursor }), [first, cursor, layer])
  function point(e: { clientX: number; clientY: number }) {
    const el = surface.current!
    const box = el.getBoundingClientRect()
    return layer.candleAt(
      ((e.clientX - box.left) * el.clientWidth) / box.width,
      ((e.clientY - box.top) * el.clientHeight) / box.height
    )
  }
  return (
    <div
      className="study-picker"
      data-desk-modal=""
      ref={surface}
      onPointerMove={(e) => {
        if (e.target === surface.current) hover(point(e))
      }}
      onPointerLeave={() => hover(undefined)}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target !== surface.current) return
        const t = point(e)
        if (t == null) return warn('Choose a candle inside the plot')
        warn('')
        if (first === undefined) {
          anchor(t)
          hover(t)
        } else finish(first, t)
      }}
    >
      <div className="study-prompt">
        <span role="status">
          {hint || (first === undefined ? 'Select first candle' : 'Select last candle')}
          <small>
            {first !== undefined ? wallMinute(first).slice(11) : ''}
            {first !== undefined && cursor !== undefined ? ' → ' : ''}
            {cursor !== undefined ? wallMinute(cursor).slice(11) : ''}
          </small>
        </span>
        {first !== undefined && (
          <button
            type="button"
            onClick={() => {
              anchor(undefined)
              hover(undefined)
              warn('')
            }}
          >
            Undo
          </button>
        )}
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Editor({
  layer,
  scope,
  initial,
  close,
}: {
  layer: StudyLayer
  scope: Scope
  initial: Studies
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [v, set] = useState(initial)
  const [picking, pick] = useState(false)
  const [all, applyAll] = useState(false)
  const [problem, error] = useState('')
  const patch = (change: Partial<Studies>) => set({ ...v, ...change })
  useEffect(() => {
    if (picking) return
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [picking])
  function save(v: Studies) {
    if (v.range === 'Fixed' && !(istTime(v.from) <= istTime(v.to)))
      return error('Select a valid start and end time.')
    try {
      for (const s of all ? scopes : [scope]) {
        const sameType = (s === 'Spot') === (scope === 'Spot')
        saveStudies(s, sameType ? v : { ...loadStudies(s), lines: v.lines })
      }
      close()
    } catch {
      pick(false)
      error('Browser storage unavailable. Enable storage to save.')
    }
  }
  if (picking)
    return (
      <RangePicker
        layer={layer}
        cancel={() => pick(false)}
        finish={(a, b) => save({ ...v, ...pickedRange(a, b) })}
      />
    )
  return (
    <dialog
      ref={ref}
      data-desk-modal=""
      aria-label="Chart indicators"
      className="study-editor"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save(v)
        }}
      >
        <header>
          <strong>
            Indicators <small> / {scope}</small>
          </strong>
          <button type="button" aria-label="Close indicators" onClick={close}>
            ×
          </button>
        </header>
        <div className="study-body">
          <h3>Exponential moving averages</h3>
          {v.lines.map((line, i) => {
            const update = (change: Partial<typeof line>) =>
              patch({ lines: v.lines.map((x, j) => (j === i ? { ...x, ...change } : x)) })
            return (
              <div className="study-row" key={i}>
                <label>
                  <input
                    type="checkbox"
                    checked={line.enabled}
                    onChange={(e) => update({ enabled: e.target.checked })}
                  />
                  EMA {i + 1}
                </label>
                <input
                  aria-label={'Period ' + (i + 1)}
                  type="number"
                  required
                  min={2}
                  max={500}
                  value={line.length || ''}
                  onChange={(e) => update({ length: Number(e.target.value), enabled: true })}
                />
                <button
                  type="button"
                  aria-label={'Cycle EMA ' + (i + 1) + ' color'}
                  style={{ color: line.color }}
                  onClick={() =>
                    update({ color: colors[(colors.indexOf(line.color) + 1) % colors.length] })
                  }
                >
                  ━━
                </button>
              </div>
            )
          })}
          <h3>{scope === 'Spot' ? 'Time at price · TPO' : 'Volume profile'}</h3>
          <div className="study-range">
            {ranges.map((r) => (
              <button
                type="button"
                key={r}
                aria-pressed={v.range === r}
                onClick={() => patch({ range: r })}
              >
                {r}
              </button>
            ))}
          </div>
          <p>
            {scope === 'Spot'
              ? 'Spot has no volume. TPO counts bars touching each price row.'
              : 'Estimated from candle volume spread across each price range.'}{' '}
            {v.range !== 'Off' && 'Uses loaded bars only. Session follows the latest trading day.'}
          </p>
          {v.range === 'Fixed' && (
            <button
              type="button"
              className="study-pick-action"
              onClick={(e) => {
                const invalid = e.currentTarget.form?.querySelector<HTMLInputElement>(
                  'input[type=number]:invalid'
                )
                if (invalid) {
                  invalid.reportValidity()
                  return
                }
                error('')
                pick(true)
              }}
            >
              Pick two candles on chart
            </button>
          )}
          {v.range === 'Fixed' &&
            (['from', 'to'] as const).map((k) => (
              <label key={k}>
                {k === 'from' ? 'From' : 'To'} · IST
                <input
                  required
                  type="datetime-local"
                  value={v[k]}
                  onChange={(e) => patch({ [k]: e.target.value })}
                />
              </label>
            ))}
          {v.range !== 'Off' && (
            <>
              {(
                [
                  ['area', 'Value area %', 50, 95],
                  ['rows', 'Price rows', 12, 120],
                  ['width', 'Width %', 8, 35],
                  ['opacity', 'Opacity %', 10, 90],
                ] as const
              ).map(([k, title, min, max]) => (
                <label key={k}>
                  {title}
                  <input
                    type="range"
                    min={min}
                    max={max}
                    value={v[k]}
                    onChange={(e) => patch({ [k]: Number(e.target.value) })}
                  />
                  <output>{v[k]}</output>
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={v.levels}
                  onChange={(e) => patch({ levels: e.target.checked })}
                />
                Only POC, VAH and VAL
              </label>
              {!v.levels && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={v.left}
                      onChange={(e) => patch({ left: e.target.checked })}
                    />
                    Align bars left
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={v.nodes}
                      onChange={(e) => patch({ nodes: e.target.checked })}
                    />
                    Highlight peaks (mint) and valleys (pink)
                  </label>
                </>
              )}
            </>
          )}
          <label>
            <input type="checkbox" checked={all} onChange={(e) => applyAll(e.target.checked)} />
            Apply to all charts
          </label>
          <p>
            {all
              ? 'EMAs on all charts. Profiles only on matching chart types.'
              : 'Saved across strikes and reloads for ' + scope + ' charts.'}
          </p>
          {problem && <p role="alert">{problem}</p>}
        </div>
        <footer>
          <button type="button" onClick={() => set(initialStudies)}>
            Reset
          </button>
          <button type="submit">Apply indicators</button>
        </footer>
      </form>
    </dialog>
  )
}
