import { scalpingApi } from '@/api/scalping'
import { useEffect, useRef, useState } from 'react'
import {
  colors,
  initialStudies,
  istTime,
  loadStudies,
  ranges,
  saveStudies,
  scopes,
  type Scope,
  type Studies,
  type StudyLayer,
  type StudyBar,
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
      {open && <Editor scope={scope} initial={active} close={() => show(false)} />}
    </>
  )
}

function Editor({ scope, initial, close }: { scope: Scope; initial: Studies; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [v, set] = useState(initial)
  const [all, applyAll] = useState(false)
  const [problem, error] = useState('')
  const patch = (change: Partial<Studies>) => set({ ...v, ...change })
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function save() {
    if (v.range === 'Fixed' && !(istTime(v.from) <= istTime(v.to)))
      return error('Select a valid start and end time.')
    try {
      for (const s of all ? scopes : [scope]) {
        const sameType = (s === 'Spot') === (scope === 'Spot')
        saveStudies(s, sameType ? v : { ...loadStudies(s), lines: v.lines })
      }
      close()
    } catch {
      error('Browser storage unavailable. Enable storage to save.')
    }
  }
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
          save()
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
