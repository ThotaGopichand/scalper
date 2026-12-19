/**
 * OIProfilePrimitive — background canvas primitive (zOrder: 'bottom') for Spot/Index
 * charts displaying right-aligned Call OI (top) & Put OI (bottom) horizontal bars
 * per strike plus dashed OI Resistance (max Call OI) and OI Support (max Put OI) lines.
 */
import type { IPrimitive, PrimitiveHost, PrimitiveRenderContext, ZOrder } from 'openalgo-charts'

export interface OIStrikeBar {
  strike: number
  call_oi: number
  put_oi: number
}

export interface OIProfileData {
  underlying: string
  exchange: string
  expiry_date: string
  max_call_oi: number
  max_put_oi: number
  resistance_strike: number | null
  support_strike: number | null
  strikes: OIStrikeBar[]
  updated_at?: string
}

export interface OIProfileOptions {
  visible: boolean
  compact?: boolean
  data?: OIProfileData | null
}

export interface OIBarRect {
  strike: number
  yCss: number
  barHCss: number
  gapCss: number
  callWCss: number
  putWCss: number
}

export function computeOIProfileLayout(params: {
  data: OIProfileData
  priceToY: (price: number) => number
  plotWidth: number
  plotHeight: number
  compact: boolean
}): {
  bars: OIBarRect[]
  resistanceY: number | null
  supportY: number | null
} {
  const { data, priceToY, plotWidth, plotHeight, compact } = params
  const strikes = data.strikes ?? []
  if (!strikes.length || plotWidth <= 0 || plotHeight <= 0) {
    return { bars: [], resistanceY: null, supportY: null }
  }

  const maxOi = Math.max(data.max_call_oi || 0, data.max_put_oi || 0)
  if (maxOi <= 0) {
    return { bars: [], resistanceY: null, supportY: null }
  }

  const positioned: Array<{ strike: number; yCss: number; call_oi: number; put_oi: number }> = []
  for (const s of strikes) {
    const yCss = priceToY(s.strike)
    if (!Number.isFinite(yCss)) continue
    if (yCss < -30 || yCss > plotHeight + 30) continue
    positioned.push({ strike: s.strike, yCss, call_oi: s.call_oi, put_oi: s.put_oi })
  }

  positioned.sort((a, b) => a.yCss - b.yCss)
  let minSpacing = 40
  for (let i = 1; i < positioned.length; i++) {
    const diff = Math.abs(positioned[i].yCss - positioned[i - 1].yCss)
    if (diff > 1 && diff < minSpacing) minSpacing = diff
  }

  const gapCss = minSpacing >= 14 ? 1 : 0.5
  const barHCss = Math.max(2, Math.min(compact ? 6 : 9, Math.floor((minSpacing - gapCss * 2) * 0.36)))
  const maxBarWidth = compact
    ? Math.min(58, plotWidth * 0.22)
    : Math.min(116, plotWidth * 0.18)

  const bars: OIBarRect[] = positioned.map((p) => ({
    strike: p.strike,
    yCss: p.yCss,
    barHCss,
    gapCss,
    callWCss: p.call_oi > 0 ? Math.max(2, (p.call_oi / maxOi) * maxBarWidth) : 0,
    putWCss: p.put_oi > 0 ? Math.max(2, (p.put_oi / maxOi) * maxBarWidth) : 0,
  }))

  const rY =
    data.resistance_strike != null && data.resistance_strike > 0
      ? priceToY(data.resistance_strike)
      : NaN
  const sY =
    data.support_strike != null && data.support_strike > 0
      ? priceToY(data.support_strike)
      : NaN

  return {
    bars,
    resistanceY: Number.isFinite(rY) && rY >= 0 && rY <= plotHeight ? rY : null,
    supportY: Number.isFinite(sY) && sY >= 0 && sY <= plotHeight ? sY : null,
  }
}

export class OIProfilePrimitive implements IPrimitive {
  private _opts: OIProfileOptions
  private _host: PrimitiveHost | null = null

  constructor(opts: OIProfileOptions) {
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

  setOptions(patch: Partial<OIProfileOptions>): void {
    const next = { ...this._opts, ...patch }
    if (
      next.visible === this._opts.visible &&
      Boolean(next.compact) === Boolean(this._opts.compact) &&
      next.data === this._opts.data
    ) {
      return
    }
    this._opts = next
    this._host?.requestUpdate()
  }

  private _drawLevelLine(
    ctx: CanvasRenderingContext2D,
    yCss: number,
    wDev: number,
    dpr: number,
    label: string,
    strokeColor: string,
    textColor: string,
    pillLeftCss: number,
    compact: boolean
  ): void {
    const yDev = Math.round(yCss * dpr) + 0.5
    ctx.save()
    ctx.strokeStyle = strokeColor
    ctx.lineWidth = Math.max(1, Math.round(dpr))
    ctx.setLineDash([6 * dpr, 5 * dpr])
    ctx.beginPath()
    ctx.moveTo(0, yDev)
    ctx.lineTo(wDev, yDev)
    ctx.stroke()
    ctx.setLineDash([])

    const fontPx = compact ? 9 : 10
    ctx.font = `600 ${Math.round(fontPx * dpr)}px ui-sans-serif, system-ui, sans-serif`
    const textW = ctx.measureText(label).width
    const padX = (compact ? 5 : 7) * dpr
    const pillW = textW + padX * 2
    const pillH = Math.round((fontPx + 6) * dpr)
    const pillX = Math.round(pillLeftCss * dpr)
    const pillY = Math.round(yDev - pillH / 2)

    ctx.fillStyle = 'rgba(16, 20, 26, 0.9)'
    ctx.strokeStyle = strokeColor
    ctx.lineWidth = Math.max(1, dpr)
    ctx.beginPath()
    const r = 4 * dpr
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(pillX, pillY, pillW, pillH, r)
    } else {
      ctx.rect(pillX, pillY, pillW, pillH)
    }
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = textColor
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5)
    ctx.restore()
  }

  draw(ctx: CanvasRenderingContext2D, rc: PrimitiveRenderContext): void {
    if (!this._opts.visible || !this._opts.data) return
    const plotW = rc.plotWidth
    const plotH = rc.plotHeight
    if (!(plotW > 0) || !(plotH > 0)) return

    const compact = Boolean(this._opts.compact)
    const dpr = rc.dpr
    const wDev = Math.round(plotW * dpr)
    const hDev = Math.round(plotH * dpr)

    const layout = computeOIProfileLayout({
      data: this._opts.data,
      priceToY: (p) => rc.priceScale.priceToY(p),
      plotWidth: plotW,
      plotHeight: plotH,
      compact,
    })

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, wDev, hDev)
    ctx.clip()

    // 1. OI Support & OI Resistance dashed lines
    const sameStrike =
      layout.resistanceY != null &&
      layout.supportY != null &&
      Math.abs(layout.resistanceY - layout.supportY) < 14
    const baseLeft = compact ? 10 : 48
    if (layout.supportY != null) {
      this._drawLevelLine(
        ctx,
        layout.supportY,
        wDev,
        dpr,
        'OI Support',
        'rgba(45, 212, 191, 0.72)',
        '#4EDEA3',
        baseLeft,
        compact
      )
    }
    if (layout.resistanceY != null) {
      this._drawLevelLine(
        ctx,
        layout.resistanceY,
        wDev,
        dpr,
        'OI Resistance',
        'rgba(217, 138, 118, 0.78)',
        '#F2A694',
        sameStrike ? baseLeft + (compact ? 80 : 104) : baseLeft,
        compact
      )
    }

    // 2. Right-aligned horizontal Call OI (top) & Put OI (bottom) bars per strike
    const strokeW = Math.max(1, Math.round(dpr))
    for (const b of layout.bars) {
      const yDev = Math.round(b.yCss * dpr)
      const hDevBar = Math.max(2, Math.round(b.barHCss * dpr))
      const gapDev = Math.max(1, Math.round(b.gapCss * dpr))

      if (b.callWCss > 0) {
        const cw = Math.round(b.callWCss * dpr)
        const cx = wDev - cw
        const cy = yDev - gapDev - hDevBar
        ctx.fillStyle = 'rgba(196, 128, 108, 0.42)'
        ctx.fillRect(cx, cy, cw, hDevBar)
        ctx.strokeStyle = 'rgba(217, 138, 118, 0.85)'
        ctx.lineWidth = strokeW
        ctx.strokeRect(cx + 0.5, cy + 0.5, Math.max(1, cw - 1), Math.max(1, hDevBar - 1))
      }

      if (b.putWCss > 0) {
        const pw = Math.round(b.putWCss * dpr)
        const px = wDev - pw
        const py = yDev + gapDev
        ctx.fillStyle = 'rgba(88, 152, 176, 0.42)'
        ctx.fillRect(px, py, pw, hDevBar)
        ctx.strokeStyle = 'rgba(116, 192, 220, 0.85)'
        ctx.lineWidth = strokeW
        ctx.strokeRect(px + 0.5, py + 0.5, Math.max(1, pw - 1), Math.max(1, hDevBar - 1))
      }
    }

    ctx.restore()
  }
}
