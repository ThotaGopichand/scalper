/**
 * Clean 1-minute scalper Volume Candles (`'scalp-volume-candle'`) for `openalgo-charts`.
 *
 * Why custom instead of `openalgo-charts`'s built-in `'volume-candle'`:
 * The built-in renderer scales width linearly by `bar.volume / visibleMaxVolume`,
 * which crushes normal bars into 1px needles after any 9:15/expiry spike and
 * causes widths to jump whenever a spike scrolls across the viewport edge.
 *
 * Instead, this module:
 *  1. Computes causal Relative Volume (`RVOL = vol[i] / median(vol[i-20..i-1])`)
 *     strictly from *prior* completed bars, so sudden 1m spikes never dilute
 *     their own baseline, EMA lag cannot mask sequential breakouts, and
 *     panning/scrolling never changes existing candle widths.
 *  2. Applies non-linear `sqrt(RVOL)` compression with bounded `[34%, 92%]` slot
 *     width and a guaranteed inter-bar gap so candles stay crisp and readable.
 *  3. Applies Option A conviction shading: muted chop (`RVOL < 0.7`), solid
 *     normal flow (`0.7–1.5`), and full-vivid high-contrast spikes (`>= 1.5`).
 */

import { type DrawItem, registerChartType, type SeriesStyle, type SeriesType } from 'openalgo-charts'

export const SCALP_VOLUME_CANDLE_TYPE = 'scalp-volume-candle' as unknown as SeriesType
export const RVOL_LOOKBACK = 20

export interface ScalpVolCandleBar {
  time: number
  volume: number
}

interface ScalpVolumeSeriesStyle extends SeriesStyle {
  scalpVolKey?: string
}

const rvolRegistry = new Map<string, Map<number, number>>()
let nextSeriesKeyId = 1
let registered = false

export function allocateScalpVolKey(): string {
  const key = `svc-${nextSeriesKeyId}`
  nextSeriesKeyId += 1
  return key
}

export function setSeriesRvolMap(key: string, map: Map<number, number>): void {
  rvolRegistry.set(key, map)
}

export function clearSeriesRvolMap(key: string): void {
  rvolRegistry.delete(key)
}

export function getSeriesRvolMap(key: string): Map<number, number> | undefined {
  return rvolRegistry.get(key)
}

function medianOfPositive(values: number[]): number {
  if (values.length === 0) return 0
  values.sort((a, b) => a - b)
  const mid = values.length >> 1
  return values.length % 2 === 1 ? values[mid] : (values[mid - 1] + values[mid]) * 0.5
}

/**
 * Compute causal relative volume (`curVol / median(prior <= 20 non-zero bars)`)
 * keyed by chart bar timestamp (`time - timeOffsetSec`).
 */
export function computeCausalRvolMap(
  candles: readonly ScalpVolCandleBar[],
  timeOffsetSec = 0,
  lookback = RVOL_LOOKBACK
): Map<number, number> {
  const map = new Map<number, number>()
  const scratch: number[] = []

  for (let i = 0; i < candles.length; i += 1) {
    const cur = candles[i]
    const v = cur.volume > 0 ? cur.volume : 0
    if (v <= 0) {
      map.set(cur.time - timeOffsetSec, 1)
      continue
    }

    scratch.length = 0
    const start = Math.max(0, i - lookback)
    for (let j = start; j < i; j += 1) {
      const pv = candles[j].volume
      if (pv > 0) scratch.push(pv)
    }

    const base = medianOfPositive(scratch)
    const rvol = base > 0 ? v / base : 1
    map.set(cur.time - timeOffsetSec, rvol)
  }

  return map
}

/**
 * O(lookback) update for only the latest forming candle on live ticks.
 */
export function updateTailCausalRvol(
  map: Map<number, number>,
  candles: readonly ScalpVolCandleBar[],
  timeOffsetSec = 0,
  lookback = RVOL_LOOKBACK
): number {
  const n = candles.length
  if (n === 0) return 1
  const lastIdx = n - 1
  const cur = candles[lastIdx]
  const v = cur.volume > 0 ? cur.volume : 0
  if (v <= 0) {
    map.set(cur.time - timeOffsetSec, 1)
    return 1
  }

  const scratch: number[] = []
  const start = Math.max(0, lastIdx - lookback)
  for (let j = start; j < lastIdx; j += 1) {
    const pv = candles[j].volume
    if (pv > 0) scratch.push(pv)
  }
  const base = medianOfPositive(scratch)
  const rvol = base > 0 ? v / base : 1
  map.set(cur.time - timeOffsetSec, rvol)
  return rvol
}

const SQRT_MIN = Math.sqrt(0.22)
const SQRT_MAX = Math.sqrt(2.5)
const SQRT_SPAN = SQRT_MAX - SQRT_MIN

/**
 * Maps `RVOL` into a device-pixel candle body width centered on `wickW`,
 * keeping quiet candles legible and spikes wide without colliding into neighbors.
 */
export function computeVolumeCandleWidthPx(
  barSpacing: number,
  dpr: number,
  rvol: number
): number {
  const safeDpr = Math.max(1, dpr)
  const wickW = Math.max(1, Math.floor(safeDpr))
  const slotPx = barSpacing * safeDpr
  if (slotPx <= 2.2) return Math.max(1, Math.floor(slotPx))

  const gapPx = Math.max(1, Math.round(safeDpr * (barSpacing >= 6 ? 1.5 : 1)))
  const maxBodyW = Math.max(wickW, Math.floor(slotPx) - gapPx)
  const minFloor = barSpacing >= 4 ? Math.round(2 * safeDpr) : 1
  const minBodyW = Math.min(maxBodyW, Math.max(wickW, Math.round(slotPx * 0.34), minFloor))

  const clampedRvol = Math.min(2.5, Math.max(0.22, Number.isFinite(rvol) ? rvol : 1))
  const norm = Math.min(1, Math.max(0, (Math.sqrt(clampedRvol) - SQRT_MIN) / SQRT_SPAN))
  const frac = 0.34 + norm * (0.92 - 0.34)
  const rawW = Math.round(slotPx * frac)
  let w = Math.max(minBodyW, Math.min(maxBodyW, rawW))

  // Align odd/even parity with wickW so the body centers cleanly on its wick.
  if (w >= 3 && w % 2 !== wickW % 2) {
    if (w - 1 >= minBodyW) w -= 1
    else if (w + 1 <= maxBodyW) w += 1
  }
  return w
}

export interface ConvictionShading {
  tier: 'low' | 'normal' | 'spike'
  bodyAlpha: number
  borderAlpha: number
  wickAlpha: number
  brightenRim: boolean
}

export function getConvictionShading(rvol: number): ConvictionShading {
  if (!Number.isFinite(rvol) || rvol < 0.7) {
    return {
      tier: 'low',
      bodyAlpha: 0.5,
      borderAlpha: 0.85,
      wickAlpha: 0.8,
      brightenRim: false,
    }
  }
  if (rvol >= 1.5) {
    return {
      tier: 'spike',
      bodyAlpha: 1,
      borderAlpha: 1,
      wickAlpha: 1,
      brightenRim: true,
    }
  }
  return {
    tier: 'normal',
    bodyAlpha: 0.88,
    borderAlpha: 1,
    wickAlpha: 0.95,
    brightenRim: false,
  }
}

function parseRgbColor(color: string): { r: number; g: number; b: number; a: number } | null {
  const c = color.trim()
  if (c.startsWith('#')) {
    const hex = c.slice(1)
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16)
      const g = parseInt(hex[1] + hex[1], 16)
      const b = parseInt(hex[2] + hex[2], 16)
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1
      if ([r, g, b, a].some(Number.isNaN)) return null
      return { r, g, b, a }
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
      if ([r, g, b, a].some(Number.isNaN)) return null
      return { r, g, b, a }
    }
    return null
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(c)
  if (!m) return null
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] === undefined ? 1 : Number(m[4]),
  }
}

function colorWithAlpha(color: string, alpha: number, brightenAmount = 0): string {
  if (alpha >= 0.999 && brightenAmount <= 0) return color
  const parsed = parseRgbColor(color)
  if (!parsed) return color
  const mix = Math.min(1, Math.max(0, brightenAmount))
  const r = Math.round(parsed.r + (255 - parsed.r) * mix)
  const g = Math.round(parsed.g + (255 - parsed.g) * mix)
  const b = Math.round(parsed.b + (255 - parsed.b) * mix)
  const a = Math.round(Math.min(1, Math.max(0, parsed.a * alpha)) * 1000) / 1000
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

function fallbackVisibleRvol(items: readonly DrawItem[]): number[] {
  const out = new Array<number>(items.length)
  const scratch: number[] = []
  for (let i = 0; i < items.length; i += 1) {
    const v = items[i].bar.volume ?? 0
    if (v <= 0) {
      out[i] = 1
      continue
    }
    scratch.length = 0
    const start = Math.max(0, i - RVOL_LOOKBACK)
    for (let j = start; j < i; j += 1) {
      const pv = items[j].bar.volume ?? 0
      if (pv > 0) scratch.push(pv)
    }
    const base = medianOfPositive(scratch)
    out[i] = base > 0 ? v / base : 1
  }
  return out
}

export function ensureScalpVolumeCandleRegistered(): void {
  if (registered) return
  if (typeof registerChartType !== 'function') return
  registered = true

  registerChartType(SCALP_VOLUME_CANDLE_TYPE, {
    defaultStyle: {},
    isPriceSeries: true,
    extents: (bar) => ({ min: bar.low, max: bar.high }),
    draw(ctx, items, toY, barSpacing, dpr, style, rc) {
      if (items.length === 0) return

      const sStyle = style as ScalpVolumeSeriesStyle
      const rvolMap = sStyle.scalpVolKey ? rvolRegistry.get(sStyle.scalpVolKey) : undefined
      const fallbackRvol = rvolMap ? null : fallbackVisibleRvol(items)

      const safeDpr = Math.max(1, dpr)
      const wickW = Math.max(1, Math.floor(safeDpr))
      const upColor = style.upColor ?? rc.theme.upColor ?? '#26a69a'
      const downColor = style.downColor ?? rc.theme.downColor ?? '#ef5350'
      const borderUpColor = style.borderUpColor ?? upColor
      const borderDownColor = style.borderDownColor ?? downColor
      const wickUpColor = style.wickUpColor ?? rc.theme.wickUpColor ?? upColor
      const wickDownColor = style.wickDownColor ?? rc.theme.wickDownColor ?? downColor
      const wickVisible = style.wickVisible !== false
      const borderVisible = style.borderVisible !== false
      const bodyVisible = style.bodyVisible !== false
      const colorByPrev = style.colorByPreviousClose === true

      ctx.save()
      try {
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i]
          const { x, bar } = item
          const prevClose = i > 0 ? items[i - 1].bar.close : item.prevClose
          const isUp =
            colorByPrev && prevClose !== undefined && Number.isFinite(prevClose)
              ? bar.close >= prevClose
              : bar.close >= bar.open

          const rvol = rvolMap
            ? (rvolMap.get(bar.time) ?? 1)
            : (fallbackRvol ? fallbackRvol[i] : 1)

          const bodyW = computeVolumeCandleWidthPx(barSpacing, safeDpr, rvol)
          const halfW = Math.floor(bodyW / 2)
          const cx = Math.round(x * safeDpr)
          const openY = Math.round(toY(bar.open) * safeDpr)
          const closeY = Math.round(toY(bar.close) * safeDpr)
          const highY = Math.round(toY(bar.high) * safeDpr)
          const lowY = Math.round(toY(bar.low) * safeDpr)

          const shading = getConvictionShading(rvol)
          const baseFill = bar.color ?? (isUp ? upColor : downColor)
          const baseWick = bar.wickColor ?? bar.color ?? (isUp ? wickUpColor : wickDownColor)
          const baseBorder =
            bar.borderColor ?? bar.color ?? (isUp ? borderUpColor : borderDownColor)

          if (wickVisible) {
            ctx.fillStyle = colorWithAlpha(baseWick, shading.wickAlpha)
            ctx.fillRect(cx - (wickW >> 1), highY, wickW, Math.max(1, lowY - highY))
          }

          const topY = Math.min(openY, closeY)
          const bodyH = Math.max(1, Math.abs(closeY - openY))
          const leftX = cx - halfW

          if (bodyVisible) {
            ctx.fillStyle = colorWithAlpha(baseFill, shading.bodyAlpha)
            ctx.fillRect(leftX, topY, bodyW, bodyH)
          }

          if (borderVisible && bodyW >= 3 && (!bodyVisible || shading.tier !== 'normal' || bar.borderColor)) {
            const rimBoost = shading.brightenRim && !bar.borderColor ? 0.28 : 0
            ctx.strokeStyle = colorWithAlpha(baseBorder, shading.borderAlpha, rimBoost)
            ctx.lineWidth = shading.tier === 'spike' && bodyW >= 6 ? Math.max(1, Math.round(safeDpr * 1.25)) : 1
            ctx.strokeRect(
              leftX + 0.5,
              topY + 0.5,
              Math.max(1, bodyW - 1),
              Math.max(1, bodyH - 1)
            )
          }
        }
      } finally {
        ctx.restore()
      }
    },
  })
}
