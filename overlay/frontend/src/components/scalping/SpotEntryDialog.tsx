/**
 * SpotEntryDialog — place Option-A 3-line Spot Auto-Entry rules (Buy ATM CE / PE).
 * Supports 1-tap dropping Entry + Pre-SL + Pre-TP onto the Index chart for drag,
 * click-to-place mode, or exact level entry.
 */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { IndexEntryState } from '@/hooks/useIndexEntry'
import { priceDecimals } from '@/lib/scalpingPrice'
import type { OptionType, ScalpingProduct } from '@/types/scalping'

interface SpotEntryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  symbol: string
  exchange: string
  foExchange: string
  expiry: string
  product: ScalpingProduct
  lots: number
  ltp?: number
  entries: IndexEntryState[]
  onSave: (entry: IndexEntryState) => void
  onDelete: (entryId: string) => void
  onStartChartPick?: (opts: { optionType: OptionType; slPts: number; tpPts: number }) => void
}

function roundSpot(v: number): number {
  return Math.round(v * 20) / 20
}

export function newEntryId(): string {
  return `se_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export function SpotEntryDialog({
  open,
  onOpenChange,
  symbol,
  exchange,
  foExchange,
  expiry,
  product,
  lots,
  ltp,
  entries,
  onSave,
  onDelete,
  onStartChartPick,
}: SpotEntryDialogProps) {
  const [optionType, setOptionType] = useState<OptionType>('CE')
  const [entryOffset, setEntryOffset] = useState(20)
  const [slPts, setSlPts] = useState(25)
  const [tpPts, setTpPts] = useState(50)
  const [entryPriceStr, setEntryPriceStr] = useState('')
  const [slPriceStr, setSlPriceStr] = useState('')
  const [tpPriceStr, setTpPriceStr] = useState('')

  const decimals = priceDecimals(exchange || 'NSE_INDEX')
  const spotRef = ltp && ltp > 0 ? ltp : 0
  const lastSeedKeyRef = useRef('')

  useEffect(() => {
    if (!open) {
      lastSeedKeyRef.current = ''
      return
    }
    if (!spotRef) return
    const seedKey = `${optionType}:${entryOffset}:${slPts}:${tpPts}:${decimals}`
    if (lastSeedKeyRef.current === seedKey) return
    lastSeedKeyRef.current = seedKey
    const trig = roundSpot(
      optionType === 'CE' ? spotRef + entryOffset : Math.max(0.05, spotRef - entryOffset)
    )
    const sl =
      slPts > 0
        ? roundSpot(optionType === 'CE' ? Math.max(0.05, trig - slPts) : trig + slPts)
        : null
    const tp =
      tpPts > 0
        ? roundSpot(optionType === 'CE' ? trig + tpPts : Math.max(0.05, trig - tpPts))
        : null
    setEntryPriceStr(trig.toFixed(decimals))
    setSlPriceStr(sl != null ? sl.toFixed(decimals) : '')
    setTpPriceStr(tp != null ? tp.toFixed(decimals) : '')
  }, [open, optionType, entryOffset, slPts, tpPts, spotRef, decimals])

  const entryNum = Number(entryPriceStr)
  const slNum = slPriceStr.trim() ? Number(slPriceStr) : null
  const tpNum = tpPriceStr.trim() ? Number(tpPriceStr) : null

  const entryErr =
    !entryPriceStr.trim() || !Number.isFinite(entryNum) || entryNum <= 0
      ? 'Enter a valid Spot trigger price'
      : null
  const slErr =
    slNum != null && (!Number.isFinite(slNum) || slNum <= 0)
      ? 'Invalid SL price'
      : slNum != null && !entryErr
        ? optionType === 'CE' && slNum >= entryNum
          ? 'Call SL must be below Entry'
          : optionType === 'PE' && slNum <= entryNum
            ? 'Put SL must be above Entry'
            : null
        : null
  const tpErr =
    tpNum != null && (!Number.isFinite(tpNum) || tpNum <= 0)
      ? 'Invalid TP price'
      : tpNum != null && !entryErr
        ? optionType === 'CE' && tpNum <= entryNum
          ? 'Call TP must be above Entry'
          : optionType === 'PE' && tpNum >= entryNum
            ? 'Put TP must be below Entry'
            : null
        : null

  const canDrop = !entryErr && !slErr && !tpErr && !!symbol && !!expiry

  const handleDropLines = () => {
    if (!canDrop) return
    const dir: 'above' | 'below' = spotRef > 0 && entryNum < spotRef ? 'below' : 'above'
    onSave({
      entryId: newEntryId(),
      symbol,
      exchange,
      foExchange,
      expiry,
      optionType,
      product,
      lots,
      triggerPrice: entryNum,
      triggerDir: dir,
      slPrice: slNum,
      tpPrice: tpNum,
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="st-panel border-[#2D3137] bg-[#181C22] text-[#DFE2EB] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between text-base font-semibold">
            <span>Spot Auto-Entry — {symbol || 'Index'}</span>
            <span className="font-mono text-xs font-normal text-[#86948A]">
              {lots}L · {product} · {expiry || 'No Expiry'}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-1 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setOptionType('CE')}
              className={`rounded border py-2 font-mono text-xs font-bold transition-colors ${
                optionType === 'CE'
                  ? 'border-[#10B981] bg-[#003824] text-[#4EDEA3]'
                  : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
              }`}
            >
              BUY ATM CE (Call)
            </button>
            <button
              type="button"
              onClick={() => setOptionType('PE')}
              className={`rounded border py-2 font-mono text-xs font-bold transition-colors ${
                optionType === 'PE'
                  ? 'border-[#EF4444] bg-[#410002] text-[#FFB4AB]'
                  : 'border-[#2D3137] bg-[#10141A] text-[#86948A] hover:text-[#DFE2EB]'
              }`}
            >
              BUY ATM PE (Put)
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label className="mb-1 block text-[10px] text-[#38BDF8]">
                Entry Spot (
                {spotRef > 0 && Number.isFinite(entryNum) && entryNum < spotRef ? '≤' : '≥'})
              </Label>
              <Input
                type="number"
                step="0.05"
                value={entryPriceStr}
                onChange={(e) => setEntryPriceStr(e.target.value)}
                className="h-8 border-[#2D3137] bg-[#10141A] font-mono text-xs"
              />
            </div>
            <div>
              <Label className="mb-1 block text-[10px] text-[#EF4444]">
                Pre-SL ({optionType === 'CE' ? '< Ent' : '> Ent'})
              </Label>
              <Input
                type="number"
                step="0.05"
                value={slPriceStr}
                onChange={(e) => setSlPriceStr(e.target.value)}
                placeholder="Optional"
                className="h-8 border-[#2D3137] bg-[#10141A] font-mono text-xs"
              />
            </div>
            <div>
              <Label className="mb-1 block text-[10px] text-[#4EDEA3]">
                Pre-TP ({optionType === 'CE' ? '> Ent' : '< Ent'})
              </Label>
              <Input
                type="number"
                step="0.05"
                value={tpPriceStr}
                onChange={(e) => setTpPriceStr(e.target.value)}
                placeholder="Optional"
                className="h-8 border-[#2D3137] bg-[#10141A] font-mono text-xs"
              />
            </div>
          </div>

          {(entryErr || slErr || tpErr) && (
            <p className="text-[11px] text-[#FFB4AB]">{entryErr || slErr || tpErr}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-1.5 text-[10px] text-[#86948A]">
            <div className="flex items-center gap-1">
              <span>Offset:</span>
              {[15, 25, 40].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setEntryOffset(v)}
                  className={`rounded px-1.5 py-0.5 font-mono ${
                    entryOffset === v ? 'bg-[#38BDF8] text-[#001D2D]' : 'bg-[#1C2026]'
                  }`}
                >
                  {optionType === 'CE' ? `+${v}` : `−${v}`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <span>SL/TP:</span>
              {[
                [20, 40],
                [25, 50],
                [35, 70],
              ].map(([s, t]) => (
                <button
                  key={`${s}-${t}`}
                  type="button"
                  onClick={() => {
                    setSlPts(s)
                    setTpPts(t)
                  }}
                  className={`rounded px-1.5 py-0.5 font-mono ${
                    slPts === s && tpPts === t ? 'bg-[#4EDEA3] text-[#002113]' : 'bg-[#1C2026]'
                  }`}
                >
                  {s}/{t}
                </button>
              ))}
            </div>
          </div>

          {entries.length > 0 && (
            <div className="space-y-1 border-t border-[#2D3137] pt-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#86948A]">
                Pending Auto-Entries ({entries.length})
              </div>
              <div className="max-h-28 space-y-1 overflow-y-auto">
                {entries.map((e) => (
                  <div
                    key={e.entryId}
                    className="flex items-center justify-between rounded border border-[#2D3137] bg-[#10141A] px-2 py-1 font-mono text-[11px]"
                  >
                    <span className={e.optionType === 'CE' ? 'text-[#4EDEA3]' : 'text-[#FFB4AB]'}>
                      BUY {e.lots}L {e.optionType} {e.triggerDir === 'above' ? '≥' : '≤'}{' '}
                      {e.triggerPrice.toFixed(decimals)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDelete(e.entryId)}
                      className="rounded px-1.5 py-0.5 text-[10px] text-[#FFB4AB] hover:bg-[#410002]"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {onStartChartPick ? (
            <Button
              type="button"
              variant="outline"
              disabled={!symbol || !expiry}
              onClick={() => {
                onStartChartPick({ optionType, slPts, tpPts })
                onOpenChange(false)
              }}
              className="border-[#38BDF8]/60 bg-transparent text-xs text-[#38BDF8] hover:bg-[#38BDF8]/10"
            >
              Click Chart to Place
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              className="text-xs text-[#86948A]"
            >
              Close
            </Button>
            <Button
              type="button"
              disabled={!canDrop}
              onClick={handleDropLines}
              className="bg-[#38BDF8] text-xs font-semibold text-[#001D2D] hover:bg-[#7DD3FC]"
            >
              Drop 3 Lines on Chart
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
