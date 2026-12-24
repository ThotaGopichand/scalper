/**
 * SetSLDialog — configure a leg's stop-loss and optional auto-trailing.
 * Configure a leg's stop-loss: initial stop-loss + trailing step + enable toggle + target.
 */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { SLState } from '@/hooks/useTrailingSL'
import { priceDecimals } from '@/lib/scalpingPrice'
import { noSlValue } from '@/lib/scalpingSL'
import type { ScalpingAction, ScalpingProduct, SelectedLeg } from '@/types/scalping'

interface SetSLDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  leg: SelectedLeg | null
  product: ScalpingProduct
  side: ScalpingAction
  entryPrice: number
  quantity: number
  ltp?: number
  existing?: SLState
  onSave: (sl: SLState) => void
  onClear?: () => void
}

export function SetSLDialog({
  open,
  onOpenChange,
  leg,
  product,
  side,
  entryPrice,
  quantity,
  ltp,
  existing,
  onSave,
  onClear,
}: SetSLDialogProps) {
  const [stoploss, setStoploss] = useState('')
  const [trailingEnabled, setTrailingEnabled] = useState(false)
  const [trailingStep, setTrailingStep] = useState('')
  const [targetPrice, setTargetPrice] = useState('')

  const legKey = leg ? `${leg.exchange}:${leg.symbol}:${product}` : ''
  const [seededKey, setSeededKey] = useState('')
  if (open && legKey && seededKey !== legKey) {
    setSeededKey(legKey)
    const activeSl =
      existing && existing.currentSl > 0 && existing.currentSl < 1_000_000_000
        ? existing.currentSl
        : existing && existing.initialSl > 0 && existing.initialSl < 1_000_000_000
          ? existing.initialSl
          : null
    setStoploss(activeSl != null ? String(activeSl) : '')
    setTrailingEnabled(existing ? existing.trailingEnabled : false)
    setTrailingStep(existing?.trailingStep ? String(existing.trailingStep) : '')
    setTargetPrice(existing?.target ? String(existing.target) : '')
  } else if (!open && seededKey !== '') {
    setSeededKey('')
  }
  // Keep latest leg/existing refs synced only when switching leg while closed->open
  const decimals = priceDecimals(leg?.exchange)
  const tickStep = decimals >= 4 ? 0.0025 : 0.05
  const tickScale = Math.round(1 / tickStep)

  // Reference price for validating stop direction: prefer live LTP, else entry.
  const hasSlText = stoploss.trim() !== ''
  const slNum = Number(stoploss)
  const refPrice = ltp != null && ltp > 0 ? ltp : entryPrice
  let directionError = ''
  if (hasSlText && (!Number.isFinite(slNum) || slNum <= 0)) {
    directionError = 'Stop-loss must be greater than 0'
  } else if (hasSlText && Number.isFinite(slNum) && slNum > 0 && refPrice > 0) {
    if (side === 'BUY' && slNum >= refPrice) {
      directionError = `Long (BUY): stop-loss must be below ${refPrice.toFixed(decimals)}`
    } else if (side === 'SELL' && slNum <= refPrice) {
      directionError = `Short (SELL): stop-loss must be above ${refPrice.toFixed(decimals)}`
    }
  }

  // Target must be on the PROFIT side, or it would trigger an immediate exit.
  const hasTgtText = targetPrice.trim() !== ''
  const tgtNum = Number(targetPrice)
  let targetError = ''
  if (hasTgtText && (!Number.isFinite(tgtNum) || tgtNum <= 0)) {
    targetError = 'Target must be greater than 0'
  } else if (hasTgtText && Number.isFinite(tgtNum) && tgtNum > 0 && refPrice > 0) {
    if (side === 'BUY' && tgtNum <= refPrice) {
      targetError = `Long (BUY): target must be above ${refPrice.toFixed(decimals)}`
    } else if (side === 'SELL' && tgtNum >= refPrice) {
      targetError = `Short (SELL): target must be below ${refPrice.toFixed(decimals)}`
    }
  }

  const ptsFromEntry = (priceVal: number): string | null => {
    if (!(entryPrice > 0) || !Number.isFinite(priceVal) || priceVal <= 0) return null
    const pts = side === 'BUY' ? priceVal - entryPrice : entryPrice - priceVal
    return `${pts >= 0 ? '+' : ''}${pts.toFixed(decimals)} pts from entry`
  }

  const slPtsHint = ptsFromEntry(slNum)
  const tgtPtsHint = ptsFromEntry(tgtNum)

  const applyPresetSL = (pts: number) => {
    if (!(refPrice > 0)) return
    const next = side === 'BUY' ? Math.max(tickStep, refPrice - pts) : refPrice + pts
    setStoploss((Math.round(next * tickScale) / tickScale).toFixed(decimals))
  }

  const applyPresetTgt = (pts: number) => {
    if (!(refPrice > 0)) return
    const next = side === 'BUY' ? refPrice + pts : Math.max(tickStep, refPrice - pts)
    setTargetPrice((Math.round(next * tickScale) / tickScale).toFixed(decimals))
  }

  // Trailing enabled with a non-positive step would appear active but never move.
  const stepNum = Number(trailingStep)
  const trailingError =
    trailingEnabled && (!hasSlText || !(Number.isFinite(stepNum) && stepNum > 0))
      ? !hasSlText
        ? 'Enter a stop-loss price to enable trailing'
        : 'Trailing step must be greater than 0'
      : ''

  const hasValidSl = hasSlText && Number.isFinite(slNum) && slNum > 0
  const hasValidTgt = hasTgtText && Number.isFinite(tgtNum) && tgtNum > 0

  const handleSave = () => {
    if (!leg) return
    if (!hasValidSl && !hasValidTgt) return
    if (quantity <= 0) return
    if (directionError || targetError || trailingError) return
    const sl = hasValidSl ? slNum : noSlValue(side)
    const step = Number(trailingStep)
    const tgt = hasValidTgt ? tgtNum : 0
    const entry = entryPrice > 0 ? entryPrice : (ltp ?? 0)
    const refLtp = ltp != null && ltp > 0 ? ltp : entry
    const anchor =
      side === 'SELL' ? (entry > 0 ? Math.min(entry, refLtp) : refLtp) : Math.max(entry, refLtp)
    onSave({
      symbol: leg.symbol,
      exchange: leg.exchange,
      product,
      side,
      entry,
      quantity,
      initialSl: sl,
      trailingEnabled: hasValidSl ? trailingEnabled : false,
      trailingStep: hasValidSl && Number.isFinite(step) && step > 0 ? step : 0,
      highestPrice: anchor,
      lowestPrice: anchor,
      currentSl: sl,
      target: tgt,
      active: true,
    })
    onOpenChange(false)
  }
  void useEffect
  void useRef

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="st-panel max-w-md border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm text-[#DFE2EB]">
            SL · Target · Trailing — {leg?.symbol ?? ''}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded border border-[#2D3137] bg-[#10141A] p-2.5 text-xs">
            <div>
              <span className="text-[#86948A]">Entry</span>
              <div className="font-mono font-semibold text-[#DFE2EB] tabular-nums">
                {entryPrice > 0 ? entryPrice.toFixed(decimals) : '—'}
              </div>
            </div>
            <div>
              <span className="text-[#86948A]">LTP</span>
              <div className="font-mono font-semibold text-[#4EDEA3] tabular-nums">
                {ltp != null ? ltp.toFixed(decimals) : '—'}
              </div>
            </div>
            <div>
              <span className="text-[#86948A]">Side</span>
              <div
                className={`font-mono font-semibold ${
                  side === 'BUY' ? 'text-[#4EDEA3]' : 'text-[#FFB4AB]'
                }`}
              >
                {side}
              </div>
            </div>
            <div>
              <span className="text-[#86948A]">Qty</span>
              <div className="font-mono font-semibold text-[#DFE2EB] tabular-nums">{quantity}</div>
            </div>
          </div>

          {quantity <= 0 && (
            <p className="text-xs text-[#FFB4AB]">
              No quantity for this leg yet — open a position (or wait for chain data) before setting
              a stop-loss.
            </p>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="sl-price" className="text-xs text-[#86948A]">
                Stop-loss price
              </Label>
              {slPtsHint && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    slPtsHint.startsWith('+') ? 'text-[#4EDEA3]' : 'text-[#FFB4AB]'
                  }`}
                >
                  {slPtsHint}
                </span>
              )}
            </div>
            <Input
              id="sl-price"
              type="number"
              inputMode="decimal"
              value={stoploss}
              onChange={(e) => setStoploss(e.target.value)}
              placeholder="e.g. 270"
              className="border-[#2D3137] bg-[#10141A] font-mono text-sm text-[#DFE2EB]"
            />
            {refPrice > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[10, 15, 20, 30].map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => applyPresetSL(pts)}
                    className="rounded border border-[#2D3137] bg-[#10141A] px-1.5 py-0.5 font-mono text-[10px] text-[#FFB4AB] hover:border-[#EF4444]/60 hover:bg-[#410002]/60"
                  >
                    -{pts} pts
                  </button>
                ))}
              </div>
            )}
            {directionError && <p className="text-xs text-[#FFB4AB]">{directionError}</p>}
          </div>

          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={trailingEnabled}
              onCheckedChange={(v) => setTrailingEnabled(v === true)}
            />
            <span className="text-sm text-[#DFE2EB]">Enable trailing stop-loss</span>
          </label>

          {trailingEnabled && (
            <div className="space-y-1">
              <Label htmlFor="sl-step" className="text-xs text-[#86948A]">
                Trailing step
              </Label>
              <Input
                id="sl-step"
                type="number"
                inputMode="decimal"
                value={trailingStep}
                onChange={(e) => setTrailingStep(e.target.value)}
                placeholder="e.g. 2"
                className="border-[#2D3137] bg-[#10141A] font-mono text-sm text-[#DFE2EB]"
              />
              <p className="text-xs text-[#86948A]">
                Every +step move in profit steps SL up by +step, keeping your risk cushion intact.
              </p>
              {trailingError && <p className="text-xs text-[#FFB4AB]">{trailingError}</p>}
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="sl-target" className="text-xs text-[#86948A]">
                Target price (optional)
              </Label>
              {tgtPtsHint && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    tgtPtsHint.startsWith('+') ? 'text-[#4EDEA3]' : 'text-[#FFB4AB]'
                  }`}
                >
                  {tgtPtsHint}
                </span>
              )}
            </div>
            <Input
              id="sl-target"
              type="number"
              inputMode="decimal"
              value={targetPrice}
              onChange={(e) => setTargetPrice(e.target.value)}
              placeholder={side === 'BUY' ? 'above entry' : 'below entry'}
              className="border-[#2D3137] bg-[#10141A] font-mono text-sm text-[#DFE2EB]"
            />
            {refPrice > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[15, 25, 40, 60].map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => applyPresetTgt(pts)}
                    className="rounded border border-[#2D3137] bg-[#10141A] px-1.5 py-0.5 font-mono text-[10px] text-[#4EDEA3] hover:border-[#10B981]/60 hover:bg-[#003824]/60"
                  >
                    +{pts} pts
                  </button>
                ))}
              </div>
            )}
            {targetError && <p className="text-xs text-[#FFB4AB]">{targetError}</p>}
          </div>
        </div>

        <DialogFooter className="gap-2">
          {existing && onClear && (
            <Button
              variant="outline"
              onClick={() => {
                onClear()
                onOpenChange(false)
              }}
              className="border-[#EF4444]/60 bg-[#410002] text-[#FFB4AB] hover:bg-[#93000A] hover:text-white"
            >
              Clear SL
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="border-[#2D3137] bg-[#10141A] text-[#DFE2EB] hover:bg-[#262A31]"
          >
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={
              quantity <= 0 ||
              (!hasValidSl && !hasValidTgt) ||
              !!directionError ||
              !!targetError ||
              !!trailingError
            }
            className="bg-[#10B981] font-semibold text-[#002113] hover:bg-[#4EDEA3]"
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
