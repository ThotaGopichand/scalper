/**
 * NiftyLevelsPrimitive — draws two background-layer (zOrder: 'bottom') visual
 * reference ladders for NIFTY 50 index charts without obstructing candles:
 *   1. Psychological round 00 / 50 price lines across the plot (behind candles)
 *      plus NiftyLevelsAxisPrimitive (zOrder: 'normal') that paints crisp 00/50
 *      tags directly onto the vertical price scale column (which openalgo-charts
 *      clips out for 'bottom' primitives).
 *   2. Daily move +/-50, +/-100, ... levels measured from Previous Day Close
 *      (PDC) across the plot (behind candles) + compact pills inside the right edge.
 */

import {
  computePriceLevels,
  type IPrimitive,
  type PrimitiveHost,
  type PrimitiveRenderContext,
  type ZOrder,
} from 'openalgo-charts'

export interface RoundLevelItem {
  price: number
  isHundred: boolean
}

export interface DailyLevelItem {
  price: number
  offset: number
  isHundred: boolean
}

export interface NiftyLevelsOptions {
  visible: boolean
  compact?: boolean
  baseStep?: number
  prevClose?: number | null
}

/** Pick an adaptive point step so zoomed-out views never crowd the chart. */
export function pickAdaptiveLevelStep(pxPerPoint: number, baseStep = 50, minGapPx = 18): number {
  if (!Number.isFinite(pxPerPoint) || pxPerPoint <= 0) return baseStep
  const candidates = [baseStep, baseStep * 2, baseStep * 5, baseStep * 10, baseStep * 20]
  for (const step of candidates) {
    if (step * pxPerPoint >= minGapPx) return step
  }
  return candidates[candidates.length - 1]
}

/** Generate round 00/50 levels within [minPrice, maxPrice]. */
export function computeRoundLevels(
  minPrice: number,
  maxPrice: number,
  step = 50
): RoundLevelItem[] {
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice || step <= 0) {
    return []
  }
  const start = Math.ceil(minPrice / step) * step
  const end = Math.floor(maxPrice / step) * step
  if (end < start) return []
  const count = Math.floor((end - start) / step) + 1
  if (count > 200) return []
  const out: RoundLevelItem[] = []
  for (let i = 0; i < count; i++) {
    const price = Math.round((start + i * step) * 100) / 100
    const mod100 = Math.abs(Math.round(price) % 100)
    out.push({ price, isHundred: mod100 === 0 })
  }
  return out
}

/** Generate daily +/-50, +/-100, ... levels anchored at prevClose within [minPrice, maxPrice]. */
export function computeDailyMoveLevels(
  minPrice: number,
  maxPrice: number,
  prevClose: number | null | undefined,
  step = 50
): DailyLevelItem[] {
  if (
    prevClose == null ||
    !Number.isFinite(prevClose) ||
    prevClose <= 0 ||
    !Number.isFinite(minPrice) ||
    !Number.isFinite(maxPrice) ||
    maxPrice <= minPrice ||
    step <= 0
  ) {
    return []
  }
  const minK = Math.ceil((minPrice - prevClose) / step)
  const maxK = Math.floor((maxPrice - prevClose) / step)
  if (maxK < minK || maxK - minK > 200) return []
  const out: DailyLevelItem[] = []
  for (let k = minK; k <= maxK; k++) {
    const offset = k * step
    out.push({
      price: prevClose + offset,
      offset,
      isHundred: offset !== 0 && Math.abs(offset) % 100 === 0,
    })
  }
  return out
}

function drawAxisPriceBadge(
  ctx: CanvasRenderingContext2D,
  rc: PrimitiveRenderContext,
  yDev: number,
  text: string,
  fill: string,
  stroke: string,
  textColor: string,
  fontPx: number
): void {
  if (rc.priceAxisSide === 'hidden' || !(rc.priceAxisWidth > 0)) return
  const dpr = rc.dpr
  const isLeft = rc.priceAxisSide === 'left'
  if (!isLeft && rc.priceAxisOffset === undefined) return

  const offset = rc.priceAxisOffset ?? 0
  const edgeX = Math.round(offset * dpr)
  const outerX = Math.round((offset + (isLeft ? -rc.priceAxisWidth : rc.priceAxisWidth)) * dpr)
  const colW = Math.abs(outerX - edgeX) - 1
  const maxH = rc.plotHeight * dpr
  const boxH = Math.round((fontPx + 5) * dpr)
  if (!Number.isFinite(edgeX) || !Number.isFinite(outerX) || colW <= 4 || maxH < boxH) return

  ctx.save()
  ctx.beginPath()
  ctx.rect(Math.min(edgeX, outerX), 0, colW + 1, maxH)
  ctx.clip()

  ctx.font = `600 ${Math.round(fontPx * dpr)}px ui-monospace, SFMono-Regular, Menlo, monospace`
  const padX = Math.min(5 * dpr, colW / 5)
  const tw = ctx.measureText(text).width
  const boxW = Math.min(colW - 2 * dpr, tw + padX * 2)
  const bx = isLeft ? edgeX - 1 - boxW : edgeX + 2 * dpr
  const cy = Math.max(boxH / 2 + dpr, Math.min(maxH - boxH / 2 - dpr, yDev))
  const by = Math.round(cy - boxH / 2)

  ctx.fillStyle = fill
  ctx.fillRect(bx, by, boxW, boxH)
  ctx.strokeStyle = stroke
  ctx.lineWidth = Math.max(1, dpr)
  ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1)

  ctx.fillStyle = textColor
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, bx + boxW / 2, cy + 0.5 * dpr, Math.max(4, boxW - 2 * padX))
  ctx.restore()
}

function optsEqual(a: NiftyLevelsOptions, b: NiftyLevelsOptions): boolean {
  return (
    a.visible === b.visible &&
    a.compact === b.compact &&
    a.baseStep === b.baseStep &&
    a.prevClose === b.prevClose
  )
}

function readScaleRange(rc: PrimitiveRenderContext): { minP: number; maxP: number } | null {
  if (!rc.priceScale?.scaled) return null
  const plotW = rc.plotWidth
  const plotH = rc.plotHeight
  if (!(plotW > 20) || !(plotH > 20)) return null
  const pTop = rc.priceScale.yToPrice(0)
  const pBottom = rc.priceScale.yToPrice(plotH)
  if (!Number.isFinite(pTop) || !Number.isFinite(pBottom)) return null
  const minP = Math.min(pTop, pBottom)
  const maxP = Math.max(pTop, pBottom)
  return maxP > minP ? { minP, maxP } : null
}

/**
 * Background plot primitive (zOrder: 'bottom'): draws horizontal 00/50 lines,
 * daily +/-50/+/-100/PDC lines, and right-edge daily pills strictly behind candles.
 */
export class NiftyLevelsPrimitive implements IPrimitive {
  private _opts: NiftyLevelsOptions
  private _host: PrimitiveHost | null = null
  private _cachedPrevClose: number | null = null
  private _lastBarsLen = -1
  private _lastBarTime = -1

  constructor(opts: NiftyLevelsOptions) {
    this._opts = { ...opts }
  }

  attached(host: PrimitiveHost): void {
    this._host = host
  }

  detached(): void {
    this._host = null
  }

  zOrder(): ZOrder {
    return 'bottom'
  }

  autoscaleInfo(): null {
    return null
  }

  hitTest(): null {
    return null
  }

  hitBounds(): null {
    return null
  }

  setOptions(patch: Partial<NiftyLevelsOptions>): void {
    const next = { ...this._opts, ...patch }
    if (optsEqual(next, this._opts)) return
    this._opts = next
    this._host?.requestUpdate()
  }

  private _resolvePrevClose(rc: PrimitiveRenderContext): number | null {
    if (
      this._opts.prevClose != null &&
      Number.isFinite(this._opts.prevClose) &&
      this._opts.prevClose > 0
    ) {
      return this._opts.prevClose
    }
    const bars = rc.bars?.() ?? []
    if (!bars.length) return null
    const tailTime = bars[bars.length - 1]?.time ?? -1
    if (bars.length !== this._lastBarsLen || tailTime !== this._lastBarTime) {
      this._lastBarsLen = bars.length
      this._lastBarTime = tailTime
      try {
        const computed = computePriceLevels({ bars, timezone: 'Asia/Kolkata' })
        this._cachedPrevClose =
          computed.previousClose != null &&
          Number.isFinite(computed.previousClose) &&
          computed.previousClose > 0
            ? computed.previousClose
            : null
      } catch {
        this._cachedPrevClose = null
      }
    }
    return this._cachedPrevClose
  }

  draw(ctx: CanvasRenderingContext2D, rc: PrimitiveRenderContext): void {
    if (!this._opts.visible) return
    const range = readScaleRange(rc)
    if (!range) return
    const { minP, maxP } = range
    const plotW = rc.plotWidth
    const plotH = rc.plotHeight

    const dpr = rc.dpr
    const pxPerPt = plotH / (maxP - minP)
    const baseStep = this._opts.baseStep ?? 50
    const compact = Boolean(this._opts.compact)
    const step = pickAdaptiveLevelStep(pxPerPt, baseStep, compact ? 16 : 18)

    const roundLevels = computeRoundLevels(minP, maxP, step)
    const prevClose = this._resolvePrevClose(rc)
    const dailyLevels = computeDailyMoveLevels(minP, maxP, prevClose, step)

    const wDev = Math.round(plotW * dpr)
    const hDev = Math.round(plotH * dpr)
    const tagFontPx = compact ? 9 : 9.5
    const minLabelGapDev = (compact ? 14 : 16) * dpr

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, wDev, hDev)
    ctx.clip()

    for (const lvl of roundLevels) {
      const yCss = rc.priceScale.priceToY(lvl.price)
      if (!Number.isFinite(yCss) || yCss < 0 || yCss > plotH) continue
      const yDev = Math.round(yCss * dpr) + 0.5
      ctx.strokeStyle = lvl.isHundred
        ? 'rgba(148, 163, 184, 0.34)'
        : 'rgba(148, 163, 184, 0.18)'
      ctx.lineWidth = Math.max(1, Math.round(dpr))
      ctx.setLineDash(lvl.isHundred ? [6 * dpr, 4 * dpr] : [2 * dpr, 4 * dpr])
      ctx.beginPath()
      ctx.moveTo(0, yDev)
      ctx.lineTo(wDev, yDev)
      ctx.stroke()
    }

    for (const dl of dailyLevels) {
      const yCss = rc.priceScale.priceToY(dl.price)
      if (!Number.isFinite(yCss) || yCss < 0 || yCss > plotH) continue
      const yDev = Math.round(yCss * dpr) + 0.5
      if (dl.offset === 0) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)'
        ctx.setLineDash([4 * dpr, 3 * dpr])
      } else if (dl.offset > 0) {
        ctx.strokeStyle = dl.isHundred
          ? 'rgba(78, 222, 163, 0.24)'
          : 'rgba(78, 222, 163, 0.14)'
        ctx.setLineDash(dl.isHundred ? [6 * dpr, 4 * dpr] : [2 * dpr, 4 * dpr])
      } else {
        ctx.strokeStyle = dl.isHundred
          ? 'rgba(248, 113, 113, 0.24)'
          : 'rgba(248, 113, 113, 0.14)'
        ctx.setLineDash(dl.isHundred ? [6 * dpr, 4 * dpr] : [2 * dpr, 4 * dpr])
      }
      ctx.lineWidth = Math.max(1, Math.round(dpr))
      ctx.beginPath()
      ctx.moveTo(0, yDev)
      ctx.lineTo(wDev, yDev)
      ctx.stroke()
    }
    ctx.setLineDash([])

    // Draw daily +/-50 / +/-100 / PDC compact pills just inside the right edge.
    const drawnDailyYs: number[] = []
    ctx.font = `600 ${Math.round(tagFontPx * dpr)}px ui-monospace, SFMono-Regular, Menlo, monospace`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    const pillPadX = (compact ? 4 : 5) * dpr
    const pillH = Math.round((tagFontPx + 5) * dpr)
    const rightMargin = (compact ? 3 : 6) * dpr

    const orderedDaily = [...dailyLevels].sort((a, b) => {
      const rank = (d: DailyLevelItem) => (d.offset === 0 ? 0 : d.isHundred ? 1 : 2)
      return rank(a) - rank(b)
    })

    for (const dl of orderedDaily) {
      const yCss = rc.priceScale.priceToY(dl.price)
      if (!Number.isFinite(yCss) || yCss < 6 || yCss > plotH - 6) continue
      const yDev = Math.round(yCss * dpr) + 0.5
      if (drawnDailyYs.some((prevY) => Math.abs(prevY - yDev) < minLabelGapDev)) continue
      drawnDailyYs.push(yDev)

      const label =
        dl.offset === 0 ? 'PDC' : `${dl.offset > 0 ? '+' : ''}${Math.round(dl.offset)}`
      const tw = ctx.measureText(label).width
      const pillW = Math.round(tw + pillPadX * 2)
      const px = wDev - rightMargin - pillW
      const py = Math.round(yDev - pillH / 2)
      if (px < 4 * dpr) continue

      if (dl.offset === 0) {
        ctx.fillStyle = 'rgba(20, 24, 31, 0.84)'
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)'
      } else if (dl.offset > 0) {
        ctx.fillStyle = 'rgba(6, 32, 24, 0.78)'
        ctx.strokeStyle = dl.isHundred
          ? 'rgba(78, 222, 163, 0.5)'
          : 'rgba(78, 222, 163, 0.28)'
      } else {
        ctx.fillStyle = 'rgba(42, 12, 15, 0.78)'
        ctx.strokeStyle = dl.isHundred
          ? 'rgba(248, 113, 113, 0.5)'
          : 'rgba(248, 113, 113, 0.28)'
      }
      ctx.lineWidth = Math.max(1, dpr)
      ctx.fillRect(px, py, pillW, pillH)
      ctx.strokeRect(px + 0.5, py + 0.5, pillW - 1, pillH - 1)

      ctx.fillStyle =
        dl.offset === 0
          ? '#FCD34D'
          : dl.offset > 0
            ? dl.isHundred
              ? '#6EE7B7'
              : 'rgba(110, 231, 183, 0.85)'
            : dl.isHundred
              ? '#FCA5A5'
              : 'rgba(252, 165, 165, 0.85)'
      ctx.fillText(label, px + pillW / 2, yDev + 0.5 * dpr)
    }

    ctx.restore()
  }
}

/**
 * Vertical scale badge primitive (zOrder: 'normal'): runs outside the plot clip
 * after _paintAxisLadders so 00/50 badges render crisply on the price axis
 * without touching any candle inside the plot.
 */
export class NiftyLevelsAxisPrimitive implements IPrimitive {
  private _opts: NiftyLevelsOptions
  private _host: PrimitiveHost | null = null

  constructor(opts: NiftyLevelsOptions) {
    this._opts = { ...opts }
  }

  attached(host: PrimitiveHost): void {
    this._host = host
  }

  detached(): void {
    this._host = null
  }

  zOrder(): ZOrder {
    return 'normal'
  }

  autoscaleInfo(): null {
    return null
  }

  hitTest(): null {
    return null
  }

  hitBounds(): null {
    return null
  }

  setOptions(patch: Partial<NiftyLevelsOptions>): void {
    const next = { ...this._opts, ...patch }
    if (optsEqual(next, this._opts)) return
    this._opts = next
    this._host?.requestUpdate()
  }

  draw(ctx: CanvasRenderingContext2D, rc: PrimitiveRenderContext): void {
    if (!this._opts.visible) return
    const range = readScaleRange(rc)
    if (!range) return
    const { minP, maxP } = range
    const plotH = rc.plotHeight
    const dpr = rc.dpr
    const pxPerPt = plotH / (maxP - minP)
    const compact = Boolean(this._opts.compact)
    const step = pickAdaptiveLevelStep(pxPerPt, this._opts.baseStep ?? 50, compact ? 16 : 18)
    const roundLevels = computeRoundLevels(minP, maxP, step)

    const axisFontPx = compact ? 9 : 10
    const minLabelGapDev = (compact ? 14 : 16) * dpr
    const orderedRound = [...roundLevels].sort((a, b) => Number(b.isHundred) - Number(a.isHundred))
    const drawnAxisYs: number[] = []

    for (const lvl of orderedRound) {
      const yCss = rc.priceScale.priceToY(lvl.price)
      if (!Number.isFinite(yCss) || yCss < 4 || yCss > plotH - 4) continue
      const yDev = Math.round(yCss * dpr) + 0.5
      if (drawnAxisYs.some((prevY) => Math.abs(prevY - yDev) < minLabelGapDev)) continue
      drawnAxisYs.push(yDev)

      const label = String(Math.round(lvl.price))
      if (lvl.isHundred) {
        drawAxisPriceBadge(
          ctx,
          rc,
          yDev,
          label,
          'rgba(51, 65, 85, 0.94)',
          'rgba(148, 163, 184, 0.78)',
          '#F8FAFC',
          axisFontPx
        )
      } else {
        drawAxisPriceBadge(
          ctx,
          rc,
          yDev,
          label,
          'rgba(24, 31, 42, 0.88)',
          'rgba(100, 116, 139, 0.48)',
          '#CBD5E1',
          axisFontPx
        )
      }
    }
  }
}
