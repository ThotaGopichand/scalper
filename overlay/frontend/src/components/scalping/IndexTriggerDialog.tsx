/**
 * IndexTriggerDialog — choose open position(s) to place individual Spot SL / TP
 * lines directly on the Index chart for drag-and-drop.
 * Each leg executes independently when hit and OCO-cancels its own option SL/TP.
 */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { type IndexTriggerState, indexTriggerKey } from '@/hooks/useIndexTrigger'
import { priceDecimals } from '@/lib/scalpingPrice'
import { inferPositionSpotBias, shortLegLabel, spotTriggerMeta } from '@/lib/scalpingSL'
import type { ScalpingPositionRow } from '@/types/scalping'

interface IndexTriggerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  symbol: string
  exchange: string
  ltp?: number
  openPositions: ScalpingPositionRow[]
  triggerMap: Record<string, IndexTriggerState>
  onSave: (state: IndexTriggerState) => void
  onClearLeg: (
    symbol: string,
    exchange: string,
    legSymbol: string,
    legExchange: string,
    legProduct: string
  ) => void
}

const STEP_PRESETS = [10, 15, 20, 30, 50, 100]

function roundSpot(val: number, tickStep = 0.05): number {
  const scale = tickStep > 0 ? Math.round(1 / tickStep) : 20
  return Math.round(val * scale) / scale
}

export function IndexTriggerDialog({
  open,
  onOpenChange,
  symbol,
  exchange,
  ltp,
  openPositions,
  triggerMap,
  onSave,
  onClearLeg,
}: IndexTriggerDialogProps) {
  const [stepPts, setStepPts] = useState(() => {
    try {
      const n = Number(localStorage.getItem('desk-offset'))
      return STEP_PRESETS.includes(n) ? n : 30
    } catch {
      return 30
    }
  })
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [highInput, setHighInput] = useState('')
  const [lowInput, setLowInput] = useState('')
  const [editError, setEditError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setEditingKey(null)
      setHighInput('')
      setLowInput('')
      setEditError(null)
    }
  }, [open])

  const decimals = priceDecimals(exchange || 'NSE_INDEX')
  const tickStep = decimals >= 4 ? 0.0025 : 0.05
  const spotRef = ltp && ltp > 0 ? ltp : 0

  const defaultBounds = (which: 'both' | 'high' | 'low', existing?: IndexTriggerState) => {
    const high =
      which === 'both' || which === 'high'
        ? spotRef > 0
          ? roundSpot(spotRef + stepPts, tickStep)
          : null
        : (existing?.highTarget ?? null)
    const low =
      which === 'both' || which === 'low'
        ? spotRef > 0
          ? roundSpot(Math.max(tickStep, spotRef - stepPts), tickStep)
          : null
        : (existing?.lowStop ?? null)
    return { high, low }
  }

  const handleDropOnChart = (pos: ScalpingPositionRow, which: 'both' | 'high' | 'low') => {
    if (!symbol || !exchange || spotRef <= 0) return
    const key = indexTriggerKey(symbol, exchange, pos.symbol, pos.exchange, pos.product)
    const existing = triggerMap[key]
    const { high, low } = defaultBounds(which, existing)
    onSave({
      symbol,
      exchange,
      legSymbol: pos.symbol,
      legExchange: pos.exchange,
      legProduct: pos.product,
      legSide: pos.netQty < 0 ? 'SELL' : 'BUY',
      highTarget: high,
      lowStop: low,
    })
    // Single open position -> jump straight back to chart so user can drag immediately.
    if (openPositions.length === 1 && which === 'both') {
      onOpenChange(false)
    }
  }

  const beginManualEdit = (pos: ScalpingPositionRow, existing?: IndexTriggerState) => {
    const key = indexTriggerKey(symbol, exchange, pos.symbol, pos.exchange, pos.product)
    setEditingKey(key)
    setHighInput(existing?.highTarget != null ? String(existing.highTarget) : '')
    setLowInput(existing?.lowStop != null ? String(existing.lowStop) : '')
    setEditError(null)
  }

  const commitManualEdit = (pos: ScalpingPositionRow) => {
    const hTrim = highInput.trim()
    const lTrim = lowInput.trim()
    const hVal = hTrim ? Number(hTrim) : null
    const lVal = lTrim ? Number(lTrim) : null
    if (hTrim && (hVal == null || !Number.isFinite(hVal) || hVal <= 0)) {
      setEditError('Invalid upper price')
      return
    }
    if (lTrim && (lVal == null || !Number.isFinite(lVal) || lVal <= 0)) {
      setEditError('Invalid lower price')
      return
    }
    if (spotRef > 0 && hVal != null && hVal <= spotRef) {
      setEditError(`Upper level must be > spot (${spotRef.toFixed(decimals)})`)
      return
    }
    if (spotRef > 0 && lVal != null && lVal >= spotRef) {
      setEditError(`Lower level must be < spot (${spotRef.toFixed(decimals)})`)
      return
    }
    if (hVal != null && lVal != null && hVal <= lVal) {
      setEditError('Upper level must be above lower level')
      return
    }
    onSave({
      symbol,
      exchange,
      legSymbol: pos.symbol,
      legExchange: pos.exchange,
      legProduct: pos.product,
      legSide: pos.netQty < 0 ? 'SELL' : 'BUY',
      highTarget: hVal,
      lowStop: lVal,
    })
    setEditingKey(null)
    setEditError(null)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between text-base font-semibold">
            <span>Spot SL / TP by Position — {symbol || 'Index'}</span>
            {spotRef > 0 && (
              <span className="font-mono text-xs font-normal text-[#86948A]">
                Spot {spotRef.toFixed(decimals)}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="flex flex-wrap gap-2 items-center justify-between rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-1.5 text-[11px]">
            <span className="text-[#86948A]">Quick drop offset from spot:</span>
            <div className="flex items-center gap-1">
              {STEP_PRESETS.map((pts) => (
                <button
                  key={pts}
                  type="button"
                  onClick={() => {
                    setStepPts(pts)
                    try {
                      localStorage.setItem('desk-offset', String(pts))
                    } catch {}
                  }}
                  className={`min-h-8 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    stepPts === pts
                      ? 'bg-[#4EDEA3] text-[#002113]'
                      : 'bg-[#1C2026] text-[#86948A] hover:text-[#DFE2EB]'
                  }`}
                >
                  ±{pts}
                </button>
              ))}
            </div>
          </div>

          {openPositions.length === 0 ? (
            <div className="rounded border border-[#2D3137] bg-[#10141A]/70 px-3 py-6 text-center text-xs text-[#86948A]">
              No open positions. Enter a trade first, then drop individual Spot SL / TP lines onto
              the index chart.
            </div>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
              {openPositions.map((pos) => {
                const key = indexTriggerKey(symbol, exchange, pos.symbol, pos.exchange, pos.product)
                const existing = triggerMap[key]
                const bias = inferPositionSpotBias(pos)
                const meta = spotTriggerMeta(bias)
                const label = shortLegLabel(pos.symbol)
                const isEditing = editingKey === key
                const pnlPositive = pos.totalPnl >= 0

                return (
                  <div
                    key={key}
                    className="rounded border border-[#2D3137] bg-[#10141A] p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-[#DFE2EB]">{label}</span>
                        <span className="rounded bg-[#1C2026] px-1.5 py-0.5 font-mono text-[10px] text-[#86948A]">
                          {pos.netQty > 0 ? `+${pos.netQty}` : pos.netQty} · {pos.product}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums ${
                            pnlPositive ? 'text-[#4EDEA3]' : 'text-[#FFB4AB]'
                          }`}
                        >
                          {pnlPositive ? '+' : ''}
                          {pos.totalPnl.toFixed(0)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        {existing ? (
                          <button
                            type="button"
                            onClick={() =>
                              onClearLeg(symbol, exchange, pos.symbol, pos.exchange, pos.product)
                            }
                            className="rounded border border-[#EF4444]/40 bg-[#410002]/60 px-2 py-0.5 text-[10px] font-semibold text-[#FFB4AB] hover:bg-[#93000A]"
                          >
                            Remove
                          </button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            disabled={spotRef <= 0}
                            onClick={() => handleDropOnChart(pos, 'both')}
                            className="h-6 bg-[#4EDEA3] px-2 text-[11px] font-semibold text-[#002113] hover:bg-[#3ad195]"
                          >
                            Drop SL & TP on Chart
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <button
                          type="button"
                          disabled={spotRef <= 0 && existing?.highTarget == null}
                          onClick={() =>
                            existing?.highTarget != null
                              ? beginManualEdit(pos, existing)
                              : handleDropOnChart(pos, 'high')
                          }
                          className="rounded border border-[#2D3137] bg-[#181C22] px-1.5 py-0.5 hover:bg-[#262A31]"
                          style={{ color: meta.high.color }}
                        >
                          {existing?.highTarget != null
                            ? `${meta.high.shortPrefix}${existing.highTarget.toFixed(decimals)}`
                            : `+ ${meta.high.badge} (≥)`}
                        </button>
                        <button
                          type="button"
                          disabled={spotRef <= 0 && existing?.lowStop == null}
                          onClick={() =>
                            existing?.lowStop != null
                              ? beginManualEdit(pos, existing)
                              : handleDropOnChart(pos, 'low')
                          }
                          className="rounded border border-[#2D3137] bg-[#181C22] px-1.5 py-0.5 hover:bg-[#262A31]"
                          style={{ color: meta.low.color }}
                        >
                          {existing?.lowStop != null
                            ? `${meta.low.shortPrefix}${existing.lowStop.toFixed(decimals)}`
                            : `+ ${meta.low.badge} (≤)`}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          isEditing ? setEditingKey(null) : beginManualEdit(pos, existing)
                        }
                        className="text-[10px] text-[#86948A] underline-offset-2 hover:text-[#DFE2EB] hover:underline"
                      >
                        {isEditing ? 'Close edit' : 'Exact price'}
                      </button>
                    </div>

                    {isEditing && (
                      <div className="mt-2 space-y-1.5 border-t border-[#2D3137] pt-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span
                              className="mb-0.5 block text-[10px] font-medium"
                              style={{ color: meta.high.color }}
                            >
                              {meta.high.label}
                            </span>
                            <Input
                              type="number"
                              step={tickStep}
                              value={highInput}
                              onChange={(e) => setHighInput(e.target.value)}
                              className="h-7 border-[#2D3137] bg-[#181C22] font-mono text-xs"
                            />
                          </div>
                          <div>
                            <span
                              className="mb-0.5 block text-[10px] font-medium"
                              style={{ color: meta.low.color }}
                            >
                              {meta.low.label}
                            </span>
                            <Input
                              type="number"
                              step={tickStep}
                              value={lowInput}
                              onChange={(e) => setLowInput(e.target.value)}
                              className="h-7 border-[#2D3137] bg-[#181C22] font-mono text-xs"
                            />
                          </div>
                        </div>
                        {editError && <p className="text-[10px] text-[#FFB4AB]">{editError}</p>}
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => commitManualEdit(pos)}
                            className="h-6 bg-[#4EDEA3] px-2.5 text-[11px] font-semibold text-[#002113]"
                          >
                            Apply
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-[#86948A]">
            Drop lines for any open position, then drag each tag directly on the index chart.
            Hitting a line exits only that leg and cancels its option SL/TP (OCO).
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            className="bg-[#262A31] text-xs font-semibold text-[#DFE2EB] hover:bg-[#353940]"
          >
            Done — Drag on Chart
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
