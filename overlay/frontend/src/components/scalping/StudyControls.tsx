import { ProfileMinutes } from '@/lib/profileMinutes'
import { scalpingApi } from '@/api/scalping'
import { useEffect, useRef, useState } from 'react'
import {
  colors,
  clearStudies,
  withRange,
  sources,
  strokes,
  type Profile,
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
  makeBox,
  type PriceBox,
  type BoxPoint,
} from '@/lib/scalpStudies'
import { Settings } from 'lucide-react'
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
  const [active, set] = useState(() => loadStudies(scope))
  useEffect(() => {
    let disposed = false,
      requested = -1
    layer.setPrevious([])
    layer.onMissingSession = (session) => {
      if (requested === session || (scope === 'Spot' && !['1m', '3m'].includes(interval))) return
      requested = session
      void previousBars(symbol, exchange, scope === 'Spot' ? interval : '1m', session)
        .then((data) => {
          if (!disposed && session === requested) layer.setPrevious(data)
        })
        .catch(() => {
          requested = -1
        })
    }
    function sync(event?: Event) {
      if (event instanceof CustomEvent && event.detail && event.detail !== scope) return
      const v = loadStudies(scope)
      set(v)
      layer.minutes?.stop()
      layer.minutes =
        scope !== 'Spot' && interval !== '1m' && v.range !== 'Off'
          ? new ProfileMinutes(symbol, exchange, interval, scalpingApi.getHistory, () =>
              layer.refreshMinutes()
            )
          : undefined
      layer.configure(v, scope === 'Spot', bars.current)
    }
    sync()
    window.addEventListener('scalper-studies', sync)
    return () => {
      disposed = true
      layer.minutes?.stop()
      layer.minutes = undefined
      layer.onMissingSession = undefined
      window.removeEventListener('scalper-studies', sync)
    }
  }, [scope, bars, layer, symbol, exchange, interval])
  return (
    <QuickStudies
      key={[symbol, exchange, interval].join(':')}
      scope={scope}
      active={active}
      layer={layer}
    />
  )
}

type EditTarget = number | Profile | 'Settings'
const profilePaths: Record<Profile, string> = {
  Session: 'M4 3v18M7 5h8M7 9h13M7 13h10M7 17h6M7 21h3',
  Visible: 'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M6 12q6-9 12 0-6 9-12 0M12 11v2',
  Rectangle: 'M3 4h18v16H3zM6 8h7M6 12h12M6 16h9',
  Fixed: 'M4 3v18M20 3v18M8 7h6M8 11h9M8 15h7M8 19h3',
  Previous: 'M4 6v5h5M4 11a8 8 0 1 1 2 7M12 7v5l3 2',
}
const descriptions: Record<Profile, string> = {
  Session: 'Latest trading session',
  Visible: 'Candles in the current view',
  Rectangle: 'Only the time and price area inside your box is counted',
  Fixed: 'Pick two candles, then drag either edge',
  Previous: 'Previous available trading session',
}

// When the editor replaces the pressed button, some mobile browsers retarget
// the synthesized click to the field under the finger. Ignore only that release.
function guardTouchRelease() {
  const guard = new AbortController()
  const options = { capture: true, signal: guard.signal }
  const done = () => guard.abort()
  window.addEventListener(
    'touchend',
    (e) => {
      if (e.cancelable) e.preventDefault()
      window.setTimeout(done, 500)
    },
    { ...options, once: true, passive: false }
  )
  window.addEventListener(
    'click',
    (e) => {
      if (e.detail === 0) return
      e.preventDefault()
      e.stopImmediatePropagation()
      done()
    },
    options
  )
  window.addEventListener('pointerdown', done, options)
  window.addEventListener('touchcancel', done, options)
  window.setTimeout(done, 6000)
}

function Shortcut({
  name,
  on,
  action,
  edit,
  children,
  color,
}: {
  name: string
  on: boolean
  action: () => void
  edit: () => void
  children: React.ReactNode
  color?: string
}) {
  const press = useRef<{ x: number; y: number; timer: number } | null>(null)
  const consumed = useRef(false)
  function stop() {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => stop, [])
  return (
    <button
      type="button"
      aria-label={name}
      title={name + ' · Hold or right-click to customize'}
      aria-pressed={on}
      style={{ '--fx-color': color ?? '#69e2c6' } as React.CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault()
        stop()
        if (!consumed.current) {
          if ((e.nativeEvent as PointerEvent).pointerType === 'touch') guardTouchRelease()
          edit()
        }
      }}
      onPointerDown={(e) => {
        stop()
        consumed.current = false
        if (e.button !== 0 || !e.isPrimary) return
        press.current = {
          x: e.clientX,
          y: e.clientY,
          timer: window.setTimeout(() => {
            consumed.current = true
            stop()
            if (e.pointerType === 'touch') guardTouchRelease()
            edit()
          }, 500),
        }
      }}
      onPointerMove={(e) => {
        const p = press.current
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) {
          consumed.current = true
          stop()
        }
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onClick={(e) => {
        if (!consumed.current || e.detail === 0) action()
        consumed.current = false
      }}
    >
      {children}
    </button>
  )
}

function QuickStudies({
  scope,
  active,
  layer,
}: {
  scope: Scope
  active: Studies
  layer: StudyLayer
}) {
  const root = useRef<HTMLDivElement>(null)
  const [expanded, expand] = useState(false)
  const [target, edit] = useState<EditTarget | null>(null)
  const [picking, pick] = useState(false)
  const [drawing, draw] = useState(false)
  const [failure, warn] = useState(false)
  const enabled = active.lines.filter((l) => l.enabled)
  const on = active.range !== 'Off' || enabled.length > 0
  const kind = scope === 'Spot' ? 'TPO' : 'volume profile'
  const previousRange = useRef(active.range)
  const [notice, notify] = useState('')
  useEffect(() => {
    if (previousRange.current === active.range) return
    previousRange.current = active.range
    const label = scope === 'Spot' ? 'TPO' : 'Volume profile'
    notify(label + ' \u00b7 ' + (active.range === 'Off' ? 'Off' : active.range))
    const timer = window.setTimeout(() => notify(''), 2000)
    return () => window.clearTimeout(timer)
  }, [active.range, scope])
  const openEditor = (t: EditTarget) => {
    expand(false)
    edit(t)
  }
  function apply(v: Studies) {
    try {
      saveStudies(scope, v)
      warn(false)
    } catch {
      warn(true)
    }
    expand(false)
    draw(false)
    pick(false)
  }
  useEffect(() => {
    if (!expanded) return
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) expand(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        expand(false)
        root.current?.querySelector('button')?.focus()
      }
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [expanded])
  return (
    <>
      <div
        className="fx-strip"
        ref={root}
        data-open={expanded}
        data-desk-modal={expanded ? '' : undefined}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) expand(false)
        }}
      >
        <button
          type="button"
          className="study-open"
          title={active.range === 'Off' ? 'Indicators' : active.range + ' ' + kind}
          aria-label={'Indicators · ' + scope}
          data-active={on}
          aria-expanded={expanded}
          onClick={() => {
            warn(false)
            expand(!expanded)
          }}
        >
          ƒx
          {on && (
            <span className="fx-dots" aria-hidden="true">
              {enabled.map((l, i) => (
                <i key={i} style={{ background: l.color }} />
              ))}
              {active.range !== 'Off' && <i />}
            </span>
          )}
        </button>
        {expanded && (
          <>
            <div className="fx-options" role="group" aria-label="Quick indicators">
              {active.lines.map((l, i) => (
                <Shortcut
                  key={i}
                  name={'EMA ' + l.length + ' · Line ' + (i + 1)}
                  on={l.enabled}
                  color={l.color}
                  action={() =>
                    apply({
                      ...active,
                      lines: active.lines.map((x, j) =>
                        i === j ? { ...x, enabled: !x.enabled } : x
                      ),
                    })
                  }
                  edit={() => openEditor(i)}
                >
                  <svg viewBox="0 0 26 9" aria-hidden="true">
                    <path d="M2 7C7 7 7 2 12 4S18 8 24 1" />
                  </svg>
                  <span>{l.length}</span>
                </Shortcut>
              ))}
              <i />
              {(['Session', 'Visible', 'Fixed', 'Previous', 'Rectangle'] as const).map((r) => (
                <Shortcut
                  key={r}
                  name={r + ' ' + kind}
                  on={active.range === r}
                  edit={() => openEditor(r)}
                  action={() => {
                    if (r === 'Rectangle' && active.range !== 'Rectangle') {
                      expand(false)
                      draw(true)
                    } else if (r === 'Fixed' && active.range !== 'Fixed') {
                      expand(false)
                      pick(true)
                    } else apply(withRange(active, active.range === r ? 'Off' : r))
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d={profilePaths[r]} />
                  </svg>
                </Shortcut>
              ))}
            </div>
            <button
              type="button"
              className="fx-gear"
              title="Indicator settings"
              aria-label="Indicator settings"
              aria-haspopup="dialog"
              onClick={() => openEditor('Settings')}
            >
              <Settings size={18} />
            </button>
          </>
        )}
      </div>
      {notice && !drawing && !expanded && !picking && target === null && (
        <span className="fx-notice" role="status">
          {notice}
        </span>
      )}
      {failure && (
        <span className="fx-error" role="alert">
          Could not save indicators
        </span>
      )}
      {!picking && target === null && (drawing || (active.range === 'Rectangle' && active.box)) && (
        <BoxControl
          key={drawing ? 'new' : 'saved'}
          layer={layer}
          box={drawing ? undefined : (active.box ?? undefined)}
          cancel={() => draw(false)}
          finish={(box) => apply({ ...withRange(active, 'Rectangle'), box })}
        />
      )}
      {!drawing && !picking && target === null && active.range === 'Fixed' && (
        <FixedHandles key={active.from + active.to} layer={layer} active={active} scope={scope} />
      )}
      {picking && (
        <RangePicker
          layer={layer}
          cancel={() => pick(false)}
          finish={(a, b) => apply({ ...withRange(active, 'Fixed'), ...pickedRange(a, b) })}
        />
      )}
      {target !== null && (
        <Editor
          anchor={root}
          target={target}
          layer={layer}
          scope={scope}
          initial={active}
          close={() => edit(null)}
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

function BoxControl({
  layer,
  box,
  finish,
  cancel,
}: {
  layer: StudyLayer
  box?: PriceBox
  finish: (box: PriceBox) => void
  cancel: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [first, setFirst] = useState<BoxPoint>()
  const [hint, warn] = useState('')
  const [dragging, drag] = useState(false)
  const press = useRef<{
    id: number
    x: number
    y: number
    origin: BoxPoint
    opposite?: BoxPoint
  } | null>(null)
  const latest = useRef(cancel)
  latest.current = cancel
  useEffect(() => {
    const el = root.current!
    if (box) {
      const corners = el.querySelectorAll('button')
      layer.onBox = (coords) => {
        corners.forEach((btn, i) => {
          const [x, y] = coords?.slice(i * 2, i * 2 + 2) ?? [-1, -1]
          const visible = coords && x >= 0 && y >= 0 && x <= coords[4] && y <= coords[5]
          const pos = Math.round(x) + 'px ' + Math.round(y) + 'px'
          if (btn.style.translate !== pos) btn.style.translate = pos
          btn.style.visibility = visible ? 'visible' : 'hidden'
        })
      }
      layer.refreshHandles()
    }
    function abandon() {
      press.current = null
      drag(false)
      layer.previewBox()
      if (!box) latest.current()
    }
    function key(e: KeyboardEvent) {
      if (box && !press.current) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        abandon()
      }
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', abandon)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', abandon)
      if (box) layer.onBox = undefined
      layer.previewBox()
    }
  }, [box, layer])
  function point(e: React.PointerEvent, clamp = false) {
    const el = root.current!,
      r = el.getBoundingClientRect()
    return layer.boxPoint(
      ((e.clientX - r.left) * el.clientWidth) / r.width,
      ((e.clientY - r.top) * el.clientHeight) / r.height,
      clamp
    )
  }
  function start(e: React.PointerEvent, opposite?: BoxPoint) {
    if (press.current || !e.isPrimary || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const origin = point(e, !!box)
    if (!origin) {
      warn('Choose a point inside the chart')
      return
    }
    warn('')
    root.current!.setPointerCapture(e.pointerId)
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, origin, opposite }
    drag(true)
  }
  function update(e: React.PointerEvent, done = false) {
    const d = press.current
    if (d && e.pointerId !== d.id) return
    const end = point(e, !!d)
    if (!end) return
    const moved = d && Math.hypot(d.x - e.clientX, d.y - e.clientY) >= 5
    const anchor = d?.opposite ?? first ?? (moved ? d?.origin : undefined)
    if (done) {
      press.current = null
      drag(false)
      if (!d || (!moved && box)) return layer.previewBox()
      if (!anchor) {
        setFirst(end)
        return
      }
    }
    if (!anchor) return
    const next = makeBox(anchor, end)
    if (next.high <= next.low) {
      if (done) {
        layer.previewBox()
        warn('Choose two different prices')
      }
      return
    }
    if (done) {
      layer.previewBox()
      finish(next)
    } else layer.previewBox(next)
  }
  function abort(e: React.PointerEvent) {
    if (press.current?.id !== e.pointerId) return
    press.current = null
    drag(false)
    layer.previewBox()
  }
  return (
    <div
      ref={root}
      className={box ? 'study-edges box-edges' : 'study-picker'}
      data-desk-modal={!box || dragging ? '' : undefined}
      onPointerDown={(e) => {
        if (!box && e.target === root.current) start(e)
      }}
      onPointerMove={(e) => {
        if (press.current || (!box && first && e.target === root.current)) update(e)
      }}
      onPointerUp={(e) => {
        if (press.current?.id === e.pointerId) update(e, true)
      }}
      onPointerCancel={abort}
      onLostPointerCapture={abort}
      onClick={(e) => e.stopPropagation()}
    >
      {box ? (
        <>
          {[true, false].map((left) => (
            <button
              type="button"
              key={String(left)}
              aria-label={left ? 'Drag upper left corner' : 'Drag lower right corner'}
              onPointerDown={(e) =>
                start(e, {
                  time: istTime(left ? box.to : box.from),
                  price: left ? box.low : box.high,
                })
              }
            >
              <span />
            </button>
          ))}
        </>
      ) : (
        <div className="study-prompt">
          <span role="status">
            {hint || (first ? 'Tap opposite corner' : 'Drag a box or tap two corners')}
            {first && (
              <small>
                {wallMinute(first.time).slice(11)} · {first.price.toFixed(2)}
              </small>
            )}
          </span>
          {first && (
            <button
              type="button"
              onClick={() => {
                layer.previewBox()
                warn('')
                setFirst(undefined)
              }}
            >
              Undo
            </button>
          )}
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}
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
  target,
  anchor,
}: {
  layer: StudyLayer
  scope: Scope
  initial: Studies
  close: () => void
  target: EditTarget
  anchor: React.RefObject<HTMLDivElement | null>
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [tab, select] = useState(
    typeof target === 'number' ? target : target === 'Settings' ? 0 : 3
  )
  const [v, set] = useState(() =>
    typeof target === 'string' && target !== 'Settings' ? withRange(initial, target) : initial
  )
  const [picking, pick] = useState(false)
  const [copy, copyTo] = useState('current')
  const [problem, error] = useState('')
  const patch = (change: Partial<Studies>) => set({ ...v, ...change })
  const line = v.lines[tab]
  const change = (p: Partial<Studies['lines'][number]>) =>
    patch({ lines: v.lines.map((l, i) => (i === tab ? { ...l, ...p } : l)) })
  const name = scope === 'Spot' ? 'Time at price · TPO' : 'Volume profile'
  useEffect(() => {
    if (picking) return
    const dialog = ref.current!
    dialog.showModal()
    function position() {
      const box = anchor.current?.getBoundingClientRect()
      dialog.style.removeProperty('--fx-x')
      dialog.style.removeProperty('--fx-y')
      if (!box || window.matchMedia('(max-width:640px),(pointer:coarse)').matches) return
      const x = Math.min(box.left, innerWidth - dialog.offsetWidth - 12)
      const y = box.top > innerHeight / 2 ? box.bottom - dialog.offsetHeight : box.top
      dialog.style.setProperty('--fx-x', Math.max(12, x) + 'px')
      dialog.style.setProperty(
        '--fx-y',
        Math.max(12, Math.min(y, innerHeight - dialog.offsetHeight - 12)) + 'px'
      )
    }
    position()
    const watch = new ResizeObserver(position)
    watch.observe(dialog)
    window.addEventListener('resize', position)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', position)
      dialog.close()
    }
  }, [picking, anchor])
  function save(value: Studies) {
    const bad = value.lines.findIndex(
      (l) => l.length < 2 || l.length > 500 || !Number.isInteger(l.length)
    )
    if (bad !== -1) {
      pick(false)
      select(bad)
      error('Use a whole period from 2 to 500.')
      return
    }
    if (value.range === 'Rectangle' && !value.box) {
      select(3)
      error('Draw a rectangle first.')
      return
    }
    if (value.range === 'Fixed' && !(istTime(value.from) <= istTime(value.to))) {
      pick(false)
      select(3)
      error('Pick two candles or set both times.')
      return
    }
    try {
      for (const s of scopes) {
        if (s !== scope && copy !== 'all' && !(copy === 'options' && (s === 'CE' || s === 'PE')))
          continue
        const same = (s === 'Spot') === (scope === 'Spot')
        saveStudies(s, same ? value : { ...loadStudies(s), lines: value.lines })
      }
      close()
    } catch {
      pick(false)
      error('Browser storage unavailable. Enable storage to save.')
    }
  }
  if (picking && v.range === 'Rectangle')
    return (
      <BoxControl layer={layer} cancel={() => pick(false)} finish={(box) => save({ ...v, box })} />
    )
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
        noValidate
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
          <div className="study-range fx-tabs">
            {[0, 1, 2, 3].map((i) => (
              <button
                type="button"
                key={i}
                aria-pressed={tab === i}
                onClick={() => {
                  select(i)
                  error('')
                }}
              >
                {i === 3 ? (scope === 'Spot' ? 'TPO' : 'Profile') : 'EMA ' + (i + 1)}
              </button>
            ))}
          </div>
          {line ? (
            <>
              <label className="fx-enable">
                <input
                  type="checkbox"
                  checked={line.enabled}
                  onChange={(e) => change({ enabled: e.target.checked })}
                />
                Show EMA {tab + 1}
                <svg width="78" height="12" aria-hidden="true">
                  <path
                    d="M2 6H76"
                    stroke={line.color}
                    strokeWidth={line.thickness}
                    strokeLinecap="round"
                    strokeDasharray={
                      line.style === 'Dashed' ? '7 4' : line.style === 'Dotted' ? '1 4' : undefined
                    }
                  />
                </svg>
              </label>
              <p>
                Exponential moving average of the selected price. The first value needs a full
                period of candles.
              </p>
              <label>
                Period
                <input
                  type="number"
                  min={2}
                  max={500}
                  inputMode="numeric"
                  value={line.length || ''}
                  onChange={(e) => change({ length: Number(e.target.value) })}
                />
              </label>
              <label>
                Price source
                <select
                  value={line.source}
                  onChange={(e) => change({ source: e.target.value as typeof line.source })}
                >
                  {sources.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Line style
                <select
                  value={line.style}
                  onChange={(e) => change({ style: e.target.value as typeof line.style })}
                >
                  {strokes.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Thickness
                <select
                  value={line.thickness}
                  onChange={(e) => change({ thickness: Number(e.target.value) })}
                >
                  {[1, 1.6, 2, 3, 4].map((c) => (
                    <option value={c} key={c}>
                      {c} px
                    </option>
                  ))}
                </select>
              </label>
              <div className="fx-swatches">
                Colour
                {colors.map((c, i) => (
                  <button
                    type="button"
                    key={c}
                    aria-label={['Gold', 'Blue', 'Lilac', 'Mint', 'Rose'][i]}
                    aria-pressed={line.color === c}
                    onClick={() => change({ color: c })}
                  >
                    <i style={{ background: c }} />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <h3>{name}</h3>
              <div className="study-range">
                {ranges.map((r) => (
                  <button
                    type="button"
                    key={r}
                    aria-pressed={v.range === r}
                    onClick={() => {
                      error('')
                      set(withRange(v, r))
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <p>
                {v.range === 'Off'
                  ? 'Select a profile to customize it.'
                  : descriptions[v.range] + '.'}{' '}
                {scope === 'Spot'
                  ? 'TPO counts bars touching each price row.'
                  : 'Estimated from 1-minute candles. Missing data uses the chart interval.'}
              </p>
              {v.range === 'Rectangle' && (
                <>
                  <button type="button" className="study-pick-action" onClick={() => pick(true)}>
                    Draw rectangle on chart
                  </button>
                  {v.box && (
                    <p>
                      {v.box.from.replace('T', ' ')} to {v.box.to.replace('T', ' ')} IST
                      <br />
                      {v.box.low.toFixed(2)} to {v.box.high.toFixed(2)}
                    </p>
                  )}
                </>
              )}
              {v.range === 'Fixed' && (
                <>
                  <button type="button" className="study-pick-action" onClick={() => pick(true)}>
                    Pick two candles on chart
                  </button>
                  {(['from', 'to'] as const).map((k) => (
                    <label key={k}>
                      {k === 'from' ? 'From' : 'To'} · IST
                      <input
                        type="datetime-local"
                        value={v[k]}
                        onChange={(e) => patch({ [k]: e.target.value })}
                      />
                    </label>
                  ))}
                </>
              )}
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
                  <div className="fx-levels">
                    {(['POC', 'VAH', 'VAL'] as const).map((k) => (
                      <label key={k}>
                        <input
                          type="checkbox"
                          checked={v[k]}
                          onChange={(e) => patch({ [k]: e.target.checked })}
                        />
                        {k}
                      </label>
                    ))}
                  </div>
                  <label>
                    <input
                      type="checkbox"
                      checked={v.levels}
                      onChange={(e) => patch({ levels: e.target.checked })}
                    />
                    Levels only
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
            </>
          )}
          <label className="fx-copy">
            Apply to
            <select value={copy} onChange={(e) => copyTo(e.target.value)}>
              <option value="current">{scope} charts</option>
              <option value="options">
                {scope === 'CE' || scope === 'PE' ? 'CE and PE' : scope + ' + CE and PE'}
              </option>
              <option value="all">All charts</option>
            </select>
          </label>
          <p>
            {copy === 'current'
              ? 'Saved across strikes and reloads.'
              : 'Copies EMAs to selected charts. TPO and volume settings stay separate.'}
          </p>
          {problem && <p role="alert">{problem}</p>}
        </div>
        <footer>
          <button
            type="button"
            onClick={() => {
              set(clearStudies(v))
              error('')
            }}
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={() => {
              set(initialStudies)
              error('')
            }}
          >
            Reset
          </button>
          <button type="submit">Apply indicators</button>
        </footer>
      </form>
    </dialog>
  )
}
