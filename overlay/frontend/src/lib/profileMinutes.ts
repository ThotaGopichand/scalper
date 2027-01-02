import type { StudyBar } from './scalpStudies'

// Chart timestamps are IST wall seconds. Keep one shared, bounded page cache.
// Only requested sessions are loaded, never calendar gaps between sessions.
type Session = {
  bars: Map<number, StudyBar>
  expires: number
  lastVolume?: number
  lastTime?: number
}
const cache = new Map<string, Session>()
const pending = new Map<string, Promise<void>>()
const day = (t: number) => Math.floor(t / 86400)
const key = (symbol: string, exchange: string, d: number) => [exchange, symbol, d].join(':')
const today = () => day(Date.now() / 1000 + 19800)
function store(id: string, data: Session) {
  cache.delete(id)
  cache.set(id, data)
  if (cache.size > 48) cache.delete(cache.keys().next().value!)
}
function save(id: string, d: number, rows: StudyBar[]) {
  const bars = new Map<number, StudyBar>()
  for (const b of rows) {
    if (
      day(b.time) === d &&
      b.time % 60 === 0 &&
      b.low > 0 &&
      b.high >= b.low &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.volume) &&
      b.volume >= 0
    )
      bars.set(b.time, b)
  }
  if (!bars.size) return false
  const prior = cache.get(id)
  // Preserve newer streaming updates while reconciling completed minutes.
  const minute = Math.floor((Date.now() / 1000 + 19800) / 60) * 60
  if (prior)
    for (const [t, b] of prior.bars) {
      if (t >= minute && b.volume > (bars.get(t)?.volume ?? -1)) bars.set(t, b)
    }
  store(id, {
    bars,
    expires: Date.now() + (d < today() ? 3600000 : 300000),
    lastTime: prior?.lastTime,
    // A newer broker snapshot already accounts for the volume since our last tick.
    lastVolume:
      prior?.lastTime != null &&
      (bars.get(prior.lastTime)?.volume ?? 0) > (prior.bars.get(prior.lastTime)?.volume ?? 0)
        ? undefined
        : prior?.lastVolume,
  })
  return true
}
// Reuse the raw response before the chart aggregates it to three minutes.
export function seedMinutes(symbol: string, exchange: string, rows: StudyBar[]) {
  if (rows.length && !exchange.endsWith('_INDEX')) {
    const d = day(rows[rows.length - 1].time)
    save(key(symbol, exchange, d), d, rows)
  }
}
type Loader = (
  symbol: string,
  exchange: string,
  interval: string,
  date: string
) => Promise<{ candles?: StudyBar[] }>
export class ProfileMinutes {
  private timer?: ReturnType<typeof setTimeout>
  private busy = false
  private stopped = false
  private wanted = new Set<number>()
  private symbol: string
  private exchange: string
  readonly interval: string
  private load: Loader
  private redraw: () => void
  constructor(
    symbol: string,
    exchange: string,
    interval: string,
    load: Loader,
    redraw: () => void
  ) {
    this.symbol = symbol
    this.exchange = exchange
    this.interval = interval
    this.load = load
    this.redraw = redraw
  }
  private id(d: number) {
    return key(this.symbol, this.exchange, d)
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }
  private schedule() {
    if (this.stopped || this.timer || this.busy || !this.wanted.size) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (this.stopped) return
      const d = [...this.wanted].find((d) => (cache.get(this.id(d))?.expires ?? 0) <= Date.now())
      if (d === undefined) return
      const id = this.id(d)
      let request = pending.get(id)
      if (!request) {
        const date = new Date(d * 86400000).toISOString().slice(0, 10)
        request = Promise.resolve()
          .then(() => this.load(this.symbol, this.exchange, '1m', date))
          .then((result) => {
            if (!save(id, d, result.candles ?? [])) throw new Error('No minute history')
          })
          .catch(() => {
            const old = cache.get(id)
            if (!old || old.expires <= Date.now())
              store(id, { bars: new Map(), expires: Date.now() + 60000 })
          })
          .finally(() => pending.delete(id))
        pending.set(id, request)
      }
      this.busy = true
      void request.then(() => {
        this.busy = false
        if (!this.stopped) {
          this.redraw()
          this.schedule()
        }
      })
    }, 180)
  }
  tick(wall: number, price: number, volume: number | null) {
    const session = cache.get(this.id(day(wall)))
    if (!session?.bars.size || volume == null || !Number.isFinite(volume) || volume < 0) return
    const time = Math.floor(wall / 60) * 60
    if (time < (session.lastTime ?? 0)) return
    const prev = session.bars.get(time)
    // A feed gap must never charge a whole missed interval to the next trade.
    if (session.lastTime != null && time - session.lastTime > 60) {
      session.expires = 0
      session.lastVolume = undefined
    }
    // Ignore stale cumulative counters rather than counting the same lots twice.
    if (session.lastVolume != null && volume < session.lastVolume) return
    const delta = volume - (session.lastVolume ?? volume)
    session.lastVolume = volume
    session.lastTime = time
    session.bars.set(time, {
      time,
      high: Math.max(prev?.high ?? price, price),
      low: Math.min(prev?.low ?? price, price),
      close: price,
      volume: (prev?.volume ?? 0) + delta,
    })
  }
  select(chart: StudyBar[], start: number, end: number) {
    const rows: StudyBar[] = []
    let fallback = false,
      loading = false
    const seconds = Number.parseInt(this.interval, 10) * 60
    const now = Date.now() / 1000 + 19800
    const wanted = new Set<number>()
    let current = -1,
      session: Session | undefined
    for (let i = start; i <= end && i >= 0 && chart[i]; i++) {
      const b = chart[i],
        d = day(b.time)
      if (d !== current) {
        current = d
        session = cache.get(this.id(d))
        if (!session || session.expires <= Date.now()) wanted.add(d)
      }
      const before = rows.length
      let total = 0
      if (session?.bars.size) {
        for (let t = b.time; t < b.time + seconds; t += 60) {
          const m = session.bars.get(t)
          if (m) {
            rows.push(m)
            total += m.volume
          }
        }
      }
      // A missing bucket or incomplete archived response must not silently drop volume.
      if (
        rows.length === before ||
        (b.volume > 0 &&
          (total === 0 ||
            (b.time + seconds <= now && total < b.volume && rows.length - before < seconds / 60)))
      ) {
        rows.length = before
        rows.push(b)
        if (wanted.has(d)) loading = true
        else fallback = true
      }
    }
    this.wanted = wanted
    this.schedule()
    return { rows, status: loading ? 'Loading 1m…' : fallback ? this.interval + ' fallback' : '1m' }
  }
}
