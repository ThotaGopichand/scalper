import type { ProfileMinutes } from './profileMinutes'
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
export const ranges = ['Off', 'Session', 'Previous', 'Visible', 'Fixed', 'Rectangle'] as const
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
export type PriceBox = { from: string; to: string; low: number; high: number }
export type BoxPoint = { time: number; price: number }
export function makeBox(a: BoxPoint, b: BoxPoint): PriceBox {
  return {
    ...pickedRange(a.time, b.time),
    low: Math.min(a.price, b.price),
    high: Math.max(a.price, b.price),
  }
}
export const initialStudies = {
  box: null as PriceBox | null,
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
    box:
      v?.box &&
      date(v.box.from) &&
      date(v.box.to) &&
      v.box.from <= v.box.to &&
      Number.isFinite(v.box.low) &&
      v.box.low >= 0 &&
      Number.isFinite(v.box.high) &&
      v.box.high > v.box.low
        ? { from: v.box.from, to: v.box.to, low: v.box.low, high: v.box.high }
        : null,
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
  if (v.range === 'Fixed' || v.range === 'Rectangle') {
    const range = v.range === 'Rectangle' ? v.box : v
    if (!range) return [0, -1]
    const a = istTime(range.from),
      z = istTime(range.to)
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
  const box = v.range === 'Rectangle' ? v.box : null
  if (v.range === 'Rectangle' && !box) return null
  if (box) {
    low = box.low
    high = box.high
    if (!(high > low)) return null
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
    if (box) {
      if (bar.high < low || bar.low > high || bar.high < bar.low) continue
      // A flat candle contributes all its volume to one bin. For non-flat
      // candles integrate uniform volume density over the actual overlap.
      if (bar.high > bar.low) {
        const lo = Math.max(low, bar.low),
          hi = Math.min(high, bar.high)
        if (hi <= lo) continue
        const first = index(lo),
          last = Math.min(rows - 1, Math.max(first, Math.ceil((hi - low) / step) - 1))
        const density = weight / (bar.high - bar.low)
        if (tpo) {
          bins[first]++
          bins[last + 1]--
          total += last - first + 1
        } else {
          total += (hi - lo) * density
          if (first === last) {
            const chunk = (hi - lo) * density
            bins[first] += chunk
            bins[first + 1] -= chunk
          } else {
            const head = (low + (first + 1) * step - lo) * density
            const tail = (hi - (low + last * step)) * density
            bins[first] += head
            bins[first + 1] -= head
            bins[last] += tail
            bins[last + 1] -= tail
            if (last > first + 1) {
              bins[first + 1] += step * density
              bins[last] -= step * density
            }
          }
        }
        continue
      }
    }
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
    total,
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

  private plot?: Pick<
    PrimitiveRenderContext,
    'timeScale' | 'priceScale' | 'plotWidth' | 'plotHeight'
  >
  onBox?: (coords?: number[]) => void
  private tempBox?: PriceBox
  boxPoint(x: number, y: number, clamp = false): BoxPoint | undefined {
    const p = this.plot
    if (!p || !this.bars.length) return
    if (!clamp && (x < 0 || x >= p.plotWidth || y < 0 || y >= p.plotHeight)) return
    const idx = Math.round(p.timeScale.xToIndex(Math.min(p.plotWidth, Math.max(0, x))))
    const bar = this.bars[clamp ? Math.min(this.bars.length - 1, Math.max(0, idx)) : idx]
    const value = p.priceScale.yToPrice(Math.max(0, Math.min(y, p.plotHeight)))
    if (!bar || !Number.isFinite(value)) return
    return { time: bar.time, price: Math.max(0, Math.round(value * 100) / 100) }
  }
  previewBox(box?: PriceBox) {
    this.tempBox = box
    this.dirty = true
    if (!box) this.lastCalc = -Infinity
    this.host?.requestUpdate()
  }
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
  minutes?: ProfileMinutes
  private minuteStatus = ''
  refreshMinutes() {
    this.dirty = true
    this.host?.requestUpdate()
  }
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
    this.tempBox = undefined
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
    const v: Studies = this.tempBox ? { ...this.v, range: 'Rectangle', box: this.tempBox } : this.v,
      b = this.bars
    this.plot = rc
    if (!b.length) {
      this.onHandles?.(-1, -1, 0, 0)
      this.onBox?.()
    }
    if (!b.length || (!this.preview && !v.lines.some((l) => l.enabled) && v.range === 'Off')) return
    const { plotWidth: w, plotHeight: h, dpr: r, timeScale: time, priceScale: price } = rc
    const first = Math.max(0, Math.ceil(time.xToIndex(0))),
      last = Math.min(b.length - 1, Math.floor(time.xToIndex(w)))
    if (!Number.isFinite(first + last) || last < first) {
      this.onHandles?.(-1, -1, 0, 0)
      this.onBox?.()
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
            this.minuteStatus = ''
            if (v.range === 'Previous' && end < 0) {
              this.profile = distribution(this.previous, 0, this.previous.length - 1, v, this.tpo)
            } else if (this.minutes && !this.tpo) {
              const { rows, status } = this.minutes.select(b, start, end)
              this.minuteStatus = rows.length ? status : ''
              this.profile = distribution(rows, 0, rows.length - 1, v, false)
            } else this.profile = distribution(b, start, end, v, this.tpo)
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
        let xMin = 0,
          xMax = w
        const box = v.range === 'Rectangle' ? v.box : null
        const p = this.profile
        if (box) {
          const [a, z] = bounds(b, v, first, last)
          if (a > z) {
            this.onBox?.()
            ctx.fillStyle = '#b8c5d0'
            ctx.fillText('Rectangle outside loaded history', 8, h - 54)
          } else {
            xMin = time.indexToX(a - 0.5)
            xMax = time.indexToX(z + 0.5)
            const top = price.priceToY(box.high),
              bottom = price.priceToY(box.low)
            this.onBox?.([xMin, top, xMax, bottom, w, h])
            ctx.fillStyle = 'rgba(71,211,192,.08)'
            ctx.fillRect(xMin, top, xMax - xMin, bottom - top)
            ctx.strokeStyle = '#57cab9'
            ctx.strokeRect(xMin, top, xMax - xMin, bottom - top)
            ctx.font = 'bold 11px system-ui'
            const text =
              (this.tpo ? 'TPO ' : 'Vol ~') +
              (p?.total ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })
            const size = ctx.measureText(text).width + 10
            const left = Math.max(0, Math.min(w - size, (xMin + xMax - size) / 2))
            const y = top > 24 ? top - 22 : bottom + 22 < h ? bottom + 5 : Math.max(1, top + 4)
            if (xMax > 0 && xMin < w && top < h && bottom > 0) {
              ctx.fillStyle = '#123831'
              ctx.fillRect(left, y, size, 17)
              ctx.fillStyle = '#a6f6e4'
              ctx.fillText(text, left + 5, y + 12)
            }
          }
        }
        ctx.font = 'bold 11px system-ui'
        if (!p && !box) {
          ctx.fillStyle = '#adbccd'
          ctx.fillText(this.tpo ? 'No bars in range' : 'No volume in range', 8, h - 54)
        } else if (p) {
          ctx.save()
          if (box) {
            const top = price.priceToY(box.high)
            ctx.beginPath()
            ctx.rect(xMin, top, xMax - xMin, price.priceToY(box.low) - top)
            ctx.clip()
          }
          const span = ((xMax - xMin) * v.width) / 100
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
              ctx.fillRect(v.left ? xMin : xMax - len, y, len, size)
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
              const text = box && xMax - xMin < 88 ? name : name + ' ' + value.toFixed(2)
              const x = v.left ? xMin + 5 : xMax - 5
              ctx.lineWidth = 3
              ctx.strokeStyle = '#091320'
              ctx.strokeText(text, x, y - 4)
              ctx.lineWidth = 1
              ctx.fillText(text, x, y - 4)
              ys.push(y)
            }
          }
          ctx.restore()
        }
        if (this.minutes && this.minuteStatus) {
          ctx.save()
          ctx.font = 'bold 11px system-ui'
          ctx.textAlign = 'left'
          ctx.fillStyle = this.minuteStatus === '1m' ? '#8db2bf' : '#ffca72'
          ctx.fillText('VP · ' + this.minuteStatus, 8, h - 14)
          ctx.restore()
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
