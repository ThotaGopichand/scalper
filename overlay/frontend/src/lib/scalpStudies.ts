import type { IPrimitive, PrimitiveHost, PrimitiveRenderContext } from 'openalgo-charts'

export type StudyBar = {
  open?: number
  time: number
  high: number
  low: number
  close: number
  volume: number
}
export const scopes = ['Spot', 'CE', 'PE', 'Futures', 'Other'] as const
export type Scope = (typeof scopes)[number]
export function studyScope(exchange: string, symbol: string): Scope {
  if (exchange.endsWith('_INDEX')) return 'Spot'
  if (symbol.endsWith('FUT')) return 'Futures'
  if (/\dCE$/.test(symbol)) return 'CE'
  if (/\dPE$/.test(symbol)) return 'PE'
  return 'Other'
}
export const ranges = ['Off', 'Session', 'Previous', 'Visible', 'Fixed'] as const
export const colors = ['#ffc65c', '#5bbaff', '#c4a1ff', '#5fe4bd', '#ff8798']
export const sources = ['Close', 'Open', 'High', 'Low', 'HL2', 'HLC3', 'OHLC4'] as const
export const strokes = ['Solid', 'Dashed', 'Dotted'] as const
const pen = {
  source: 'Close' as (typeof sources)[number],
  style: 'Solid' as (typeof strokes)[number],
  thickness: 1.6,
}
const profileDefaults = {
  rows: 48,
  area: 70,
  width: 18,
  opacity: 44,
  left: false,
  levels: false,
  nodes: false,
  POC: true,
  VAH: true,
  VAL: true,
}
type ProfileStyle = typeof profileDefaults
export type Profile = Exclude<(typeof ranges)[number], 'Off'>
export const initialStudies = {
  ...profileDefaults,
  profiles: {} as Partial<Record<Profile, ProfileStyle>>,
  lines: [
    { ...pen, enabled: false, length: 9, color: colors[0] },
    { ...pen, enabled: false, length: 21, color: colors[1] },
    { ...pen, enabled: false, length: 50, color: colors[2] },
  ],
  range: 'Off' as (typeof ranges)[number],
  from: '',
  to: '',
}
export type Studies = typeof initialStudies
const key = (s: Scope) => 'scalper.studies.v1.' + s
const bounded = (x: number, min: number, max: number, defaultValue: number) =>
  Number.isInteger(x) && x >= min && x <= max ? x : defaultValue
function profileStyle(v?: ProfileStyle): ProfileStyle {
  const d = profileDefaults
  return {
    rows: bounded(v?.rows ?? d.rows, 12, 120, 48),
    area: bounded(v?.area ?? d.area, 50, 95, 70),
    width: bounded(v?.width ?? d.width, 8, 35, 18),
    opacity: bounded(v?.opacity ?? d.opacity, 10, 90, 44),
    left: v?.left === true,
    levels: v?.levels === true,
    nodes: v?.nodes === true,

    POC: v?.POC !== false,
    VAH: v?.VAH !== false,
    VAL: v?.VAL !== false,
  }
}
// Retain the flat fields for existing v1 preferences and saved workspaces.
export function withRange(v: Studies, range: Studies['range']): Studies {
  if (range === v.range) return v
  const profiles = { ...v.profiles }
  if (v.range !== 'Off') profiles[v.range] = profileStyle(v)
  const style =
    range === 'Off'
      ? profileStyle(v)
      : (profiles[range] ?? (Object.keys(profiles).length ? profileDefaults : profileStyle(v)))
  return { ...v, ...style, profiles, range }
}
export const clearStudies = (v: Studies): Studies => ({
  ...withRange(v, 'Off'),
  lines: v.lines.map((l) => ({ ...l, enabled: false })),
})
export function normalize(v: Studies): Studies {
  const d = initialStudies
  const date = (s: string) =>
    typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s) ? s : ''
  return {
    lines: d.lines.map((item, i) => {
      const line = v?.lines?.[i]
      return {
        enabled: line?.enabled === true,
        length: bounded(line?.length, 2, 500, item.length),
        color: colors.includes(line?.color) ? line.color : item.color,
        source: sources.includes(line?.source) ? line.source : pen.source,
        style: strokes.includes(line?.style) ? line.style : pen.style,
        thickness: [1, 1.6, 2, 3, 4].includes(line?.thickness) ? line.thickness : pen.thickness,
      }
    }),
    range: ranges.includes(v?.range) ? v.range : 'Off',
    ...profileStyle(v),
    profiles: Object.fromEntries(
      ranges
        .filter((k) => k !== 'Off' && v?.profiles?.[k])
        .map((k) => [k, profileStyle(v.profiles[k as Profile])])
    ),
    from: date(v?.from),
    to: date(v?.to),
  }
}
export function loadStudies(s: Scope) {
  try {
    return normalize(JSON.parse(localStorage.getItem(key(s)) || 'null'))
  } catch {
    return initialStudies
  }
}
export function saveStudies(s: Scope, v: Studies) {
  localStorage.setItem(key(s), JSON.stringify(normalize(v)))
  window.dispatchEvent(new CustomEvent('scalper-studies', { detail: s }))
}
export const studySnapshot = () => Object.fromEntries(scopes.map((s) => [s, loadStudies(s)]))
export function restoreStudies(settings?: Partial<Record<Scope, Studies>>) {
  for (const s of scopes) if (settings?.[s]) saveStudies(s, settings[s]!)
}
// ScalpChart stores IST wall seconds and subtracts the offset only at the chart API.
const day = (t: number) => Math.floor(t / 86400)
export const istTime = (s: string) => Date.parse(s + ':00Z') / 1000
export function bounds(b: StudyBar[], v: Studies, first: number, last: number) {
  let start = 0,
    end = b.length - 1
  if (end < 0 || v.range === 'Off') return [0, -1]
  if (v.range === 'Visible') return [Math.max(0, first), Math.min(last, end)]
  if (v.range === 'Fixed') {
    const a = istTime(v.from),
      z = istTime(v.to)
    if (!(a <= z) || a < b[0].time || z > b[end].time) return [0, -1]
    while (start <= end && b[start].time < a) start++
    while (end >= start && b[end].time > z) end--
  } else {
    const today = day(b[end].time)
    if (v.range === 'Previous') while (end >= 0 && day(b[end].time) === today) end--
    start = end
    while (start > 0 && day(b[start - 1].time) === day(b[end].time)) start--
  }
  return [start, end]
}
// Equal weight per touched bin for candle volume estimates. TPO counts one visit
// per bar instead. A difference array keeps work linear in bars + price rows.
export function distribution(b: StudyBar[], start: number, end: number, v: Studies, tpo: boolean) {
  if (start < 0 || start > end || !b[end]) return null
  let low = Infinity,
    high = -Infinity
  for (let i = start; i <= end; i++) {
    low = Math.min(low, b[i].low)
    high = Math.max(high, b[i].high)
  }
  if (!Number.isFinite(high - low)) return null
  const rows = high === low ? 1 : v.rows,
    step = (high - low) / rows
  const index = (p: number) =>
    step ? Math.min(rows - 1, Math.max(0, Math.floor((p - low) / step))) : 0
  const bins = new Float64Array(rows + 1)
  let total = 0
  for (let i = start; i <= end; i++) {
    const bar = b[i],
      weight = tpo ? 1 : bar.volume
    if (!(weight > 0 && Number.isFinite(weight))) continue
    const a = index(bar.low),
      z = index(bar.high),
      n = z - a + 1
    if (n <= 0) continue
    const amount = tpo ? 1 : weight / n
    bins[a] += amount
    bins[z + 1] -= amount
    total += tpo ? n : weight
  }
  if (!total) return null
  let peak = 0
  for (let i = 1; i < rows; i++) {
    bins[i] += bins[i - 1]
    if (bins[i] > bins[peak]) peak = i
  }
  let a = peak,
    z = peak,
    amount = bins[peak]
  while (amount < (total * v.area) / 100 && (a > 0 || z < rows - 1)) {
    if (z === rows - 1 || (a > 0 && bins[a - 1] >= bins[z + 1])) amount += bins[--a]
    else amount += bins[++z]
  }
  return {
    bins: bins.subarray(0, rows),
    peak,
    a,
    z,
    low,
    step,
    poc: low + (peak + 0.5) * step,
    val: low + a * step,
    vah: low + (z + 1) * step,
  }
}

function price(b: StudyBar, source: (typeof sources)[number]) {
  switch (source) {
    case 'High':
      return b.high
    case 'Low':
      return b.low
    case 'Open':
      return b.open ?? b.close
    case 'HL2':
      return (b.high + b.low) / 2
    case 'HLC3':
      return (b.high + b.low + b.close) / 3
    case 'OHLC4':
      return ((b.open ?? b.close) + b.high + b.low + b.close) / 4
    default:
      return b.close
  }
}
export function updateEma(
  b: StudyBar[],
  period: number,
  values: number[],
  start: number,
  source: (typeof sources)[number] = 'Close'
) {
  values.length = b.length
  const alpha = 2 / (period + 1)
  for (let i = start; i < b.length; i++) {
    if (i < period - 1) values[i] = NaN
    else if (i === period - 1) {
      let sum = 0
      for (let j = 0; j < period; j++) sum += price(b[j], source)
      values[i] = sum / period
    } else values[i] = values[i - 1] + alpha * (price(b[i], source) - values[i - 1])
  }
}

export const wallMinute = (time: number) => new Date(time * 1000).toISOString().slice(0, 16)

export function pickedRange(a: number, b: number) {
  return { from: wallMinute(Math.min(a, b)), to: wallMinute(Math.max(a, b)) }
}

export type FixedEdge = 'from' | 'to'
export function shiftEdge(
  bars: StudyBar[],
  range: [number, number],
  edge: FixedEdge,
  delta: number
): [number, number] {
  const [a, b] = range
  return edge === 'from'
    ? [Math.min(b, Math.max(0, a + Math.round(delta))), b]
    : [a, Math.max(a, Math.min(bars.length - 1, b + Math.round(delta)))]
}
export class StudyLayer implements IPrimitive {
  onHandles?: (left: number, right: number, width: number, height: number) => void
  private dragRange?: [number, number]

  getFixedRange() {
    return this.fixed
  }
  moveEdge(start: [number, number], edge: FixedEdge, dx: number) {
    if (!this.plot || !this.bars[start[0]] || !this.bars[start[1]] || this.v.range !== 'Fixed')
      return
    const scale = this.plot.timeScale
    const delta = scale.xToIndex(dx) - scale.xToIndex(0)
    if (!Number.isFinite(delta)) return
    const next = shiftEdge(this.bars, start, edge, delta)
    if (!this.dragRange || next[0] !== this.dragRange[0] || next[1] !== this.dragRange[1]) {
      this.dragRange = next
      this.dirty = true
      this.host?.requestUpdate()
    }
    return wallMinute(this.bars[next[edge === 'from' ? 0 : 1]].time)
  }
  endDrag() {
    if (!this.dragRange) return
    this.dragRange = undefined
    this.dirty = true
    this.lastCalc = -Infinity
    this.host?.requestUpdate()
  }
  refreshHandles() {
    this.host?.requestUpdate()
  }

  private plot?: Pick<PrimitiveRenderContext, 'timeScale' | 'plotWidth' | 'plotHeight'>
  private preview?: { first?: number; cursor?: number }
  private fixed?: [number, number]

  candleAt(x: number, y: number) {
    const plot = this.plot
    if (!plot || x < 0 || y < 0 || x >= plot.plotWidth || y >= plot.plotHeight) return undefined
    return this.bars[Math.round(plot.timeScale.xToIndex(x))]?.time
  }

  previewRange(points?: { first?: number; cursor?: number }) {
    this.preview = points
    this.host?.requestUpdate()
  }

  private drawBand(ctx: CanvasRenderingContext2D, rc: PrimitiveRenderContext) {
    const { timeScale: time, plotHeight: h } = rc
    const a = this.preview?.first ?? this.preview?.cursor
    const b = this.preview?.cursor ?? a
    const find = (t: number | undefined) =>
      t == null ? -1 : this.bars.findIndex((bar) => bar.time === t)
    const [first, last] = this.preview
      ? [find(a), find(b)]
      : (this.dragRange ?? this.fixed ?? [-1, -1])
    if (first < 0 || last < 0) return
    const left = time.indexToX(Math.min(first, last) - 0.5)
    const right = time.indexToX(Math.max(first, last) + 0.5)
    if (!this.preview) this.onHandles?.(left, right, rc.plotWidth, h)
    ctx.save()
    ctx.fillStyle = this.preview ? 'rgba(71,211,192,.16)' : 'rgba(71,211,192,.055)'
    ctx.fillRect(left, 0, right - left, h)
    ctx.strokeStyle = this.preview ? '#69edd6' : '#409991'
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    for (const x of [left, right]) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
    }
    ctx.stroke()
    ctx.restore()
  }

  private host?: PrimitiveHost
  private v = initialStudies
  private series: number[][] = []
  private bars: StudyBar[] = []
  private profile: ReturnType<typeof distribution> = null
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  private view = ''
  private lastCalc = -Infinity
  private tpo = false
  private previous: StudyBar[] = []
  onMissingSession?: (dayNumber: number) => void
  setPrevious(bars: StudyBar[]) {
    this.previous = bars
    this.dirty = true
    this.host?.requestUpdate()
  }
  attached(host: PrimitiveHost) {
    this.host = host
  }
  detached() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.plot = undefined
    this.host = undefined
  }
  zOrder() {
    return 'normal' as const
  }
  autoscaleInfo() {
    return null
  }
  hitTest() {
    return null
  }
  hitBounds() {
    return null
  }
  configure(v: Studies, tpo: boolean, bars: StudyBar[]) {
    this.dragRange = undefined
    this.v = v
    this.tpo = tpo
    this.reset(bars)
    this.host?.requestUpdate()
  }
  reset(bars: StudyBar[]) {
    clearTimeout(this.timer)
    this.timer = undefined
    this.bars = bars
    if (!bars.length) {
      this.previous = []
      this.dragRange = undefined
    }
    if (
      this.v.range === 'Previous' &&
      bars.length &&
      day(bars[0].time) === day(bars[bars.length - 1].time)
    ) {
      this.onMissingSession?.(day(bars[0].time))
    }
    this.fixed = undefined
    this.profile = null
    this.lastCalc = -Infinity
    this.view = ''
    this.dirty = true
    this.series = this.v.lines.map((line) => {
      const out: number[] = []
      if (line.enabled) updateEma(bars, line.length, out, 0, line.source)
      return out
    })
  }
  tick() {
    const n = this.bars.length
    this.v.lines.forEach((line, i) => {
      if (line.enabled)
        updateEma(this.bars, line.length, this.series[i], Math.max(0, n - 1), line.source)
    })
    if (this.v.range !== 'Previous') this.dirty = true
  }
  draw(ctx: CanvasRenderingContext2D, rc: PrimitiveRenderContext) {
    const v = this.v,
      b = this.bars
    this.plot = rc
    if (!b.length) this.onHandles?.(-1, -1, 0, 0)
    if (!b.length || (!this.preview && !v.lines.some((l) => l.enabled) && v.range === 'Off')) return
    const { plotWidth: w, plotHeight: h, dpr: r, timeScale: time, priceScale: price } = rc
    const first = Math.max(0, Math.ceil(time.xToIndex(0))),
      last = Math.min(b.length - 1, Math.floor(time.xToIndex(w)))
    if (!Number.isFinite(first + last) || last < first) {
      this.onHandles?.(-1, -1, 0, 0)
      return
    }
    ctx.save()
    try {
      ctx.scale(r, r)
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.clip()
      if (this.preview) this.drawBand(ctx, rc)
      if (!this.preview && v.range !== 'Off') {
        const view = v.range === 'Visible' ? first + ':' + last : String(day(b[b.length - 1].time))
        if (view !== this.view) {
          this.dirty = true
          this.view = view
        }
        if (this.dirty) {
          const now = performance.now(),
            wait = 200 - (now - this.lastCalc)
          if (wait <= 0) {
            const [start, end] = this.dragRange ?? bounds(b, v, first, last)
            this.fixed = v.range === 'Fixed' && start <= end ? [start, end] : undefined
            this.profile =
              v.range === 'Previous' && end < 0
                ? distribution(this.previous, 0, this.previous.length - 1, v, this.tpo)
                : distribution(b, start, end, v, this.tpo)
            this.lastCalc = now
            this.dirty = false
          } else if (!this.timer)
            this.timer = setTimeout(() => {
              this.timer = undefined
              this.host?.requestUpdate()
            }, wait + 1)
        }
        if (this.fixed || this.dragRange) this.drawBand(ctx, rc)
        else this.onHandles?.(-1, -1, 0, 0)
        const p = this.profile
        ctx.font = 'bold 11px system-ui'
        if (!p) {
          ctx.fillStyle = '#adbccd'
          ctx.fillText(this.tpo ? 'No bars in range' : 'No volume in range', 8, h - 54)
        } else {
          const span = (w * v.width) / 100
          if (!v.levels) {
            ctx.globalAlpha = v.opacity / 100
            p.bins.forEach((n, i) => {
              if (n <= 0) return
              const len = (span * n) / p.bins[p.peak],
                y = price.priceToY(p.low + (i + 1) * p.step)
              const size = Math.max(1, price.priceToY(p.low + i * p.step) - y - 0.5)
              ctx.fillStyle =
                i === p.peak ? '#ffc35c' : i >= p.a && i <= p.z ? '#62c5ff' : '#8c99b1'
              if (v.nodes && i !== p.peak && i > 0 && i < p.bins.length - 1) {
                if (n > p.bins[i - 1] && n > p.bins[i + 1]) ctx.fillStyle = '#46e4b1'
                if (n < p.bins[i - 1] && n < p.bins[i + 1]) ctx.fillStyle = '#e899c3'
              }
              ctx.fillRect(v.left ? 0 : w - len, y, len, size)
            })
            ctx.globalAlpha = 1
          }
          const ys: number[] = []
          for (const [name, value] of [
            ['POC', p.poc],
            ['VAH', p.vah],
            ['VAL', p.val],
          ] as const) {
            if (!v[name]) continue
            const y = price.priceToY(value)
            if (y < 0 || y > h) continue
            ctx.strokeStyle = ctx.fillStyle = name === 'POC' ? '#ffc35c' : '#82bced'
            ctx.setLineDash([4, 5])
            ctx.beginPath()
            ctx.moveTo(0, y)
            ctx.lineTo(w, y)
            ctx.stroke()
            if (ys.every((old) => Math.abs(old - y) > 14)) {
              ctx.textAlign = v.left ? 'left' : 'right'
              const text = name + ' ' + value.toFixed(2)
              const x = v.left ? 5 : w - 5
              ctx.lineWidth = 3
              ctx.strokeStyle = '#091320'
              ctx.strokeText(text, x, y - 4)
              ctx.lineWidth = 1
              ctx.fillText(text, x, y - 4)
              ys.push(y)
            }
          }
        }
      }
      ctx.setLineDash([])

      v.lines.forEach((line, j) => {
        if (!line.enabled) return
        ctx.lineWidth = line.thickness
        ctx.lineCap = line.style === 'Dotted' ? 'round' : 'butt'
        ctx.setLineDash(line.style === 'Solid' ? [] : line.style === 'Dashed' ? [7, 4] : [1, 4])
        ctx.strokeStyle = line.color
        ctx.beginPath()
        for (
          let i = Math.max(first - 1, line.length - 1);
          i <= Math.min(b.length - 1, last + 1);
          i++
        ) {
          ctx.lineTo(time.indexToX(i), price.priceToY(this.series[j][i]))
        }
        ctx.stroke()
      })
    } finally {
      ctx.restore()
    }
  }
}
