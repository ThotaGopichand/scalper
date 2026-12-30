import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import {
  Check,
  Clock3,
  FileChartColumn,
  SlidersHorizontal,
  Settings2,
  Volume2,
  Search,
} from 'lucide-react'
import { SettingsSheet, OneClickSetting, SettingSwitch, ThemeGallery } from './MobileSettings'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { ScalpThemeId } from '@/lib/scalpingThemes'
import type { ScalpingProduct } from '@/types/scalping'

export type MobileExchange = 'NFO' | 'BFO' | 'MCX' | 'CDS'
const MOBILE_EXCHANGES: MobileExchange[] = ['NFO', 'BFO', 'MCX', 'CDS']

interface MobileConfigDialogProps {
  initialSection: 'Contract' | 'Orders'
  open: boolean
  onOpenChange: (open: boolean) => void
  niftyOnly?: boolean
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
  initialSection,
  open,
  onOpenChange,
  niftyOnly,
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
    <SettingsSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery('')
        onOpenChange(next)
      }}
      title="Instrument settings"
      summary={
        <span>
          {underlying} · {expiry} · {product}
        </span>
      }
      sandbox={appMode === 'analyzer'}
      initialSection={initialSection}
      footer={
        <div className="flex shrink-0 items-center gap-4 border-t border-[#293440] px-4 py-2 text-xs">
          <Link to="/dashboard" className="text-[#a8bdd5]">
            Dashboard
          </Link>
          <Link to="/scalping" className="text-[#a8bdd5]">
            Desktop UI
          </Link>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setQuery('')
              onOpenChange(false)
            }}
            className="ml-auto h-9 bg-[#64e3bf] px-5 text-xs font-semibold text-[#0b2922]"
          >
            Done
          </Button>
        </div>
      }
      sections={[
        {
          label: 'Contract',
          icon: FileChartColumn,
          content: (
            <div className="ms-contract">
              <div className="grid grid-cols-[1fr_1fr_1.3fr] gap-2 py-2 text-[11px] text-[#9eadbf]">
                <div className="min-w-0 space-y-1">
                  Exchange
                  <Select
                    disabled={niftyOnly}
                    value={exchange}
                    onValueChange={(v) => {
                      setQuery('')
                      onExchangeChange(v as MobileExchange)
                    }}
                  >
                    <SelectTrigger aria-label="Exchange">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-[#324151] bg-[#181C22] text-[#DFE2EB]">
                      {MOBILE_EXCHANGES.map((x) => (
                        <SelectItem key={x} value={x}>
                          {x}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1">
                  Product
                  <Select
                    value={product}
                    onValueChange={(v) => onProductChange(v as ScalpingProduct)}
                  >
                    <SelectTrigger aria-label="Product">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-[#324151] bg-[#181C22] text-[#DFE2EB]">
                      <SelectItem value="MIS">MIS</SelectItem>
                      <SelectItem value="NRML">NRML</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1">
                  Expiry
                  <Select value={expiry} onValueChange={onExpiryChange} disabled={!expiries.length}>
                    <SelectTrigger aria-label="Expiry">
                      <SelectValue placeholder="—" />
                    </SelectTrigger>
                    <SelectContent className="border-[#324151] bg-[#181C22] text-[#DFE2EB]">
                      {expiries.filter(Boolean).map((e) => (
                        <SelectItem value={e} key={e}>
                          {e}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="ms-row">
                <Clock3 aria-hidden="true" />
                <span className="flex-1">Timeframe</span>
                {timeframeControl}
              </div>
              <div hidden={niftyOnly} className="relative mt-3">
                <Search
                  size={16}
                  aria-hidden="true"
                  className="absolute left-3 top-3 text-[#94a8bb]"
                />
                <Input
                  aria-label="Search instruments"
                  placeholder="Search instruments"
                  className="h-10 pl-9"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div hidden={niftyOnly} className="mt-1">
                {matches.map((sym) => (
                  <button
                    type="button"
                    key={sym}
                    aria-pressed={sym === underlying}
                    className="ms-row px-1 font-mono text-xs aria-pressed:text-[#64e3bf]"
                    onClick={() => {
                      onSelectUnderlying(sym)
                      setQuery('')
                    }}
                  >
                    <span className="flex-1">{sym}</span>
                    {sym === underlying && <Check aria-hidden="true" />}
                  </button>
                ))}
                {matches.length === 0 && (
                  <p className="py-4 text-xs text-[#a7bacd]">
                    {allUnderlyings.length
                      ? 'No instruments match this search.'
                      : 'No instruments available.'}
                  </p>
                )}
              </div>
            </div>
          ),
        },
        {
          label: 'Orders',
          icon: SlidersHorizontal,
          content: (
            <>
              <OneClickSetting armed={armed} onChange={onArmedChange} />

              <div className="space-y-3 pt-4">
                <div className="font-semibold text-[#DFE2EB]">Set levels on entry</div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    aria-label="Enable stop-loss"
                    checked={predefSlOn}
                    onCheckedChange={(v) => onPredefSlOnChange(v === true)}
                  />
                  <span className="w-16 text-[#b6c6d4]">Stop-loss</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!predefSlOn}
                    aria-label="Stop-loss value"
                    value={predefSlValue}
                    onChange={(e) => onPredefSlValueChange(e.target.value)}
                    placeholder="0"
                    className="h-9 flex-1 border-[#2D3137] bg-[#181C22] text-xs"
                  />
                  <Select
                    value={predefSlUnit}
                    onValueChange={(v) => onPredefSlUnitChange(v as 'PTS' | 'PCT')}
                  >
                    <SelectTrigger
                      aria-label="Stop-loss unit"
                      className="h-9 w-16 border-[#2D3137] bg-[#181C22] text-xs"
                    >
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
                    aria-label="Enable target"
                    checked={predefTgtOn}
                    onCheckedChange={(v) => onPredefTgtOnChange(v === true)}
                  />
                  <span className="w-16 text-[#b6c6d4]">Target</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!predefTgtOn}
                    aria-label="Target value"
                    value={predefTgtValue}
                    onChange={(e) => onPredefTgtValueChange(e.target.value)}
                    placeholder="0"
                    className="h-9 flex-1 border-[#2D3137] bg-[#181C22] text-xs"
                  />
                  <Select
                    value={predefTgtUnit}
                    onValueChange={(v) => onPredefTgtUnitChange(v as 'PTS' | 'PCT')}
                  >
                    <SelectTrigger
                      aria-label="Target unit"
                      className="h-9 w-16 border-[#2D3137] bg-[#181C22] text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                      <SelectItem value="PTS">Pts</SelectItem>
                      <SelectItem value="PCT">%</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="w-[92px] pl-7 text-xs text-[#b6c6d4]">Trail step</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    disabled={!predefSlOn}
                    aria-label="Trailing step"
                    value={predefTrailStep}
                    onChange={(e) => onPredefTrailStepChange(e.target.value)}
                    placeholder="Optional"
                    className="h-9 flex-1 border-[#2D3137] bg-[#181C22] text-xs"
                  />
                </div>
              </div>
            </>
          ),
        },
        {
          label: 'App',
          icon: Settings2,
          content: (
            <>
              {onSoundEnabledChange && (
                <SettingSwitch
                  icon={Volume2}
                  label="Sound & haptics"
                  checked={soundEnabled}
                  onChange={onSoundEnabledChange}
                />
              )}
              <ThemeGallery value={chartTheme} onChange={onChartThemeChange} />
            </>
          ),
        },
      ]}
    />
  )
}
