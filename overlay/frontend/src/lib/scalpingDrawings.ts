/**
 * Drawing controller & custom Vertical Points ruler helper for Desktop scalper charts.
 */
import type { Chart } from 'openalgo-charts'
import type { DrawingController, DrawingsDocument, DrawingTool } from 'openalgo-charts/draw'

export type ScalpDrawTool = 'rectangle' | 'vertical-points' | 'horizontal-line' | 'eraser' | null

const DRAW_STORAGE_PREFIX = 'oa-scalp-drawings'

export function drawingStorageKey(symbol: string, exchange: string, interval: string): string {
  return `${DRAW_STORAGE_PREFIX}:${exchange.toUpperCase()}:${symbol.toUpperCase()}:${interval}`
}

export function loadStoredDrawings(key: string): DrawingsDocument | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as DrawingsDocument
    if (!parsed || !Array.isArray(parsed.drawings)) return null
    return parsed
  } catch {
    return null
  }
}

export function saveStoredDrawings(key: string, doc: DrawingsDocument): void {
  try {
    if (!doc.drawings.length) {
      localStorage.removeItem(key)
      return
    }
    localStorage.setItem(key, JSON.stringify(doc))
  } catch {
    /* ignore storage quota failures */
  }
}

function pointSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

const VERTICAL_POINTS_TOOL: DrawingTool = {
  id: 'vertical-points',
  name: 'Points Scale',
  points: 2,
  angleLock: true,
  defaultStyle: { color: '#38BDF8', lineWidth: 1.5, showLabels: true },
  draw(c) {
    if (c.pts.length < 2) return
    const [p0, p1] = c.pts
    const [a0, a1] = c.drawing.points
    const dpr = c.rc.dpr
    const ctx = c.ctx
    const color = c.style.color || '#38BDF8'

    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(1, (c.style.lineWidth || 1.5) * dpr)
    ctx.setLineDash([])

    // Primary connecting line from Point A to Point B
    ctx.beginPath()
    ctx.moveTo(p0.x, p0.y)
    ctx.lineTo(p1.x, p1.y)
    ctx.stroke()

    // Tiny horizontal end caps on Point A and Point B for crisp vertical reference
    const cap = 5 * dpr
    ctx.beginPath()
    ctx.moveTo(p0.x - cap, p0.y)
    ctx.lineTo(p0.x + cap, p0.y)
    ctx.moveTo(p1.x - cap, p1.y)
    ctx.lineTo(p1.x + cap, p1.y)
    ctx.stroke()

    // Plain vertical points number only (no +, no %, no bar count)
    const ptsDiff = Math.abs(a1.price - a0.price)
    const text = c.formatPrice(ptsDiff)
    const mx = (p0.x + p1.x) / 2
    const my = (p0.y + p1.y) / 2

    ctx.font = `600 ${11 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`
    const padX = 5 * dpr
    const boxH = 16 * dpr
    const boxW = ctx.measureText(text).width + padX * 2
    const bx = mx - boxW / 2
    const by = my - boxH / 2

    ctx.fillStyle = 'rgba(16, 20, 26, 0.92)'
    ctx.fillRect(bx, by, boxW, boxH)
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(1, dpr)
    ctx.strokeRect(bx, by, boxW, boxH)

    ctx.fillStyle = '#DFE2EB'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, mx, my + 0.5 * dpr)
    ctx.restore()
  },
  distance(x, y, c) {
    if (c.pts.length < 2) return null
    const [p0, p1] = c.pts
    return pointSegmentDist(x, y, p0.x, p0.y, p1.x, p1.y)
  },
}

let cachedDrawTier: typeof import('openalgo-charts/draw') | null = null

export function applyScalpDrawTool(
  ctrl: Pick<DrawingController, 'activeTool' | 'setTool' | 'erasing' | 'setEraser'>,
  tool: ScalpDrawTool
): void {
  if (tool === 'eraser') {
    if (!ctrl.erasing()) ctrl.setEraser(true)
    return
  }
  if (ctrl.erasing()) ctrl.setEraser(false)
  if (ctrl.activeTool() !== tool) ctrl.setTool(tool)
}

export async function attachScalpDrawings(chart: Chart): Promise<DrawingController | null> {
  const tier = cachedDrawTier ?? (await import('openalgo-charts/draw'))
  cachedDrawTier = tier
  if (!tier.hasDrawingTool(VERTICAL_POINTS_TOOL.id)) {
    tier.registerDrawingTool(VERTICAL_POINTS_TOOL)
  }
  return new tier.DrawingController(chart, {
    magnet: 'off',
    stayInDrawingMode: false,
  })
}
