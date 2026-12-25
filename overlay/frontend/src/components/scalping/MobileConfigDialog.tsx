import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { ChartThemePicker } from '@/components/scalping/ChartThemePicker'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { ScalpThemeId } from '@/lib/scalpingThemes'
import type { ScalpingProduct } from '@/types/scalping'

export type MobileExchange = 'NFO' | 'BFO' | 'MCX' | 'CDS'
const MOBILE_EXCHANGES: MobileExchange[] = ['NFO', 'BFO', 'MCX', 'CDS']

interface MobileConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  exchange: MobileExchange
  onExchangeChange: (ex: MobileExchange) => void
  underlying: string
  allUnderlyings: string[]
  onSelectUnderlying: (sym: string) => void
  expiry: string
  expiries: string[]
  onExpiryChange: (exp: string) => void
  product: ScalpingProduct
  onProductChange: (prod: ScalpingProduct) => void
  timeframeControl: ReactNode
  armed: boolean
  onArmedChange: (armed: boolean) => void
  appMode: string
  predefSlOn: boolean
  onPredefSlOnChange: (on: boolean) => void
  predefSlValue: string
  onPredefSlValueChange: (val: string) => void
  predefSlUnit: 'PTS' | 'PCT'
  onPredefSlUnitChange: (unit: 'PTS' | 'PCT') => void
  predefTgtOn: boolean
  onPredefTgtOnChange: (on: boolean) => void
  predefTgtValue: string
  onPredefTgtValueChange: (val: string) => void
  predefTgtUnit: 'PTS' | 'PCT'
  onPredefTgtUnitChange: (unit: 'PTS' | 'PCT') => void
  predefTrailStep: string
  onPredefTrailStepChange: (val: string) => void
  soundEnabled?: boolean
  onSoundEnabledChange?: (on: boolean) => void
  chartTheme: ScalpThemeId
  onChartThemeChange: (id: ScalpThemeId) => void
}

export function MobileConfigDialog({
  open,
  onOpenChange,
  exchange,
  onExchangeChange,
  underlying,
  allUnderlyings,
  onSelectUnderlying,
  expiry,
  expiries,
  onExpiryChange,
  product,
  onProductChange,
  armed,
  onArmedChange,
  timeframeControl,
  appMode,
  predefSlOn,
  onPredefSlOnChange,
  predefSlValue,
  onPredefSlValueChange,
  predefSlUnit,
  onPredefSlUnitChange,
  predefTgtOn,
  onPredefTgtOnChange,
  predefTgtValue,
  onPredefTgtValueChange,
  predefTgtUnit,
  onPredefTgtUnitChange,
  predefTrailStep,
  onPredefTrailStepChange,
  soundEnabled = true,
  onSoundEnabledChange,
  chartTheme,
  onChartThemeChange,
}: MobileConfigDialogProps) {
  const [query, setQuery] = useState('')
  const matches = query.trim()
    ? allUnderlyings
        .filter((u) => u.toUpperCase().includes(query.trim().toUpperCase()))
        .slice(0, 60)
    : allUnderlyings.slice(0, 30)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] max-w-md overflow-y-auto border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between pr-6 text-sm text-[#DFE2EB]">
            <span>Instrument &amp; Trade Settings</span>
            <span
              className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase ${
                appMode === 'analyzer'
                  ? 'bg-[#2A1700] text-[#FFB95F]'
                  : 'bg-[#93000A] text-[#FFDAD6]'
              }`}
            >
              {appMode === 'analyzer' ? 'Sandbox' : 'Live'}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs text-[#86948A]">
            Switch exchange, underlying, expiry, product, and auto SL/Target.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {/* One-Click Arm */}
          <div className="flex items-center justify-between rounded border border-[#2D3137] bg-[#10141A] px-3 py-2">
            <div>
              <div className="font-semibold text-[#DFE2EB]">One-Click Trading</div>
              <div className="text-[11px] text-[#86948A]">
                Required to fire instant Buy Call / Put orders
              </div>
            </div>
            <Switch
              aria-label="One-Click Trading"
              checked={armed}
              onCheckedChange={onArmedChange}
            />
          </div>

          {timeframeControl}

          {onSoundEnabledChange && (
            <div className="flex items-center justify-between rounded border border-[#2D3137] bg-[#10141A] px-3 py-2">
              <div>
                <div className="font-semibold text-[#DFE2EB]">Sound &amp; Haptics</div>
                <div className="text-[11px] text-[#86948A]">
                  Play tactile audio &amp; vibration cues on entry, exit, and BE
                </div>
              </div>
              <Switch checked={soundEnabled} onCheckedChange={onSoundEnabledChange} />
            </div>
          )}

          {/* Exchange + Product */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] text-[#86948A]">Exchange</label>
              <Select value={exchange} onValueChange={(v) => onExchangeChange(v as MobileExchange)}>
                <SelectTrigger className="h-8 border-[#2D3137] bg-[#10141A] font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                  {MOBILE_EXCHANGES.map((x) => (
                    <SelectItem key={x} value={x} className="font-mono text-xs">
                      {x}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-[#86948A]">Product</label>
              <Select value={product} onValueChange={(v) => onProductChange(v as ScalpingProduct)}>
                <SelectTrigger className="h-8 border-[#2D3137] bg-[#10141A] font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                  <SelectItem value="MIS" className="font-mono text-xs">
                    MIS
                  </SelectItem>
                  <SelectItem value="NRML" className="font-mono text-xs">
                    NRML
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Underlying search & quick chips */}
          <div className="space-y-1.5">
            <label className="text-[11px] text-[#86948A]">Underlying ({underlying})</label>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter underlying (e.g. NIFTY, BANKNIFTY)…"
              className="h-8 border-[#2D3137] bg-[#10141A] font-mono text-xs"
            />
            <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto rounded border border-[#2D3137] bg-[#10141A] p-1.5">
              {matches.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    onSelectUnderlying(u)
                    setQuery('')
                  }}
                  className={`rounded px-2 py-1 font-mono text-[11px] font-semibold ${
                    u === underlying
                      ? 'bg-[#3C4A42] text-[#4EDEA3]'
                      : 'bg-[#1C2026] text-[#DFE2EB] hover:bg-[#262A31]'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          {/* Expiry */}
          <div className="space-y-1">
            <label className="text-[11px] text-[#86948A]">Expiry</label>
            <div className="flex flex-wrap gap-1.5">
              {expiries.slice(0, 6).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => onExpiryChange(e)}
                  className={`rounded border px-2 py-1 font-mono text-[11px] font-semibold ${
                    e === expiry
                      ? 'border-[#4EDEA3] bg-[#3C4A42] text-[#4EDEA3]'
                      : 'border-[#2D3137] bg-[#10141A] text-[#DFE2EB]'
                  }`}
                >
                  {e}
                </button>
              ))}
            </div>
          </div>

          {/* Predefined SL & Target */}
          <div className="space-y-2 rounded border border-[#2D3137] bg-[#10141A] p-2.5">
            <div className="font-semibold text-[#DFE2EB]">Auto SL &amp; Target on Entry</div>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={predefSlOn}
                onCheckedChange={(v) => onPredefSlOnChange(v === true)}
              />
              <span className="w-8 text-[#86948A]">SL</span>
              <Input
                type="number"
                inputMode="decimal"
                disabled={!predefSlOn}
                value={predefSlValue}
                onChange={(e) => onPredefSlValueChange(e.target.value)}
                placeholder="0"
                className="h-7 flex-1 border-[#2D3137] bg-[#181C22] text-xs"
              />
              <Select
                value={predefSlUnit}
                onValueChange={(v) => onPredefSlUnitChange(v as 'PTS' | 'PCT')}
              >
                <SelectTrigger className="h-7 w-16 border-[#2D3137] bg-[#181C22] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                  <SelectItem value="PTS">Pts</SelectItem>
                  <SelectItem value="PCT">%</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={predefTgtOn}
                onCheckedChange={(v) => onPredefTgtOnChange(v === true)}
              />
              <span className="w-8 text-[#86948A]">TGT</span>
              <Input
                type="number"
                inputMode="decimal"
                disabled={!predefTgtOn}
                value={predefTgtValue}
                onChange={(e) => onPredefTgtValueChange(e.target.value)}
                placeholder="0"
                className="h-7 flex-1 border-[#2D3137] bg-[#181C22] text-xs"
              />
              <Select
                value={predefTgtUnit}
                onValueChange={(v) => onPredefTgtUnitChange(v as 'PTS' | 'PCT')}
              >
                <SelectTrigger className="h-7 w-16 border-[#2D3137] bg-[#181C22] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                  <SelectItem value="PTS">Pts</SelectItem>
                  <SelectItem value="PCT">%</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 pt-0.5">
              <span className="w-[54px] pl-6 text-[11px] text-[#86948A]">Trail</span>
              <Input
                type="number"
                inputMode="decimal"
                disabled={!predefSlOn}
                value={predefTrailStep}
                onChange={(e) => onPredefTrailStepChange(e.target.value)}
                placeholder="0 (optional step)"
                className="h-7 flex-1 border-[#2D3137] bg-[#181C22] text-xs"
              />
            </div>
          </div>

          {/* Chart Candle Theme */}
          <div className="space-y-1.5 rounded border border-[#2D3137] bg-[#10141A] p-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#DFE2EB]">Chart Candle Theme</span>
              <span className="font-mono text-[10px] text-[#86948A]">6 palettes</span>
            </div>
            <ChartThemePicker inline value={chartTheme} onChange={onChartThemeChange} />
          </div>

          <div className="flex items-center justify-between pt-1">
            <div className="flex gap-2">
              <Link
                to="/dashboard"
                className="rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-1.5 text-[11px] text-[#86948A] hover:text-[#DFE2EB]"
              >
                Dashboard
              </Link>
              <Link
                to="/scalping"
                className="rounded border border-[#2D3137] bg-[#10141A] px-2.5 py-1.5 text-[11px] text-[#86948A] hover:text-[#DFE2EB]"
              >
                Desktop UI
              </Link>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="h-8 bg-[#10B981] px-4 text-xs font-semibold text-[#002113] hover:bg-[#4EDEA3]"
            >
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
