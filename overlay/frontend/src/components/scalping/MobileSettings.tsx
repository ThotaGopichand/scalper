import { Check, ChevronRight, type LucideIcon, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getScalpTheme, SCALP_THEMES, type ScalpThemeId } from '@/lib/scalpingThemes'
import './mobile-settings.css'

interface Section {
  label: string
  icon: LucideIcon
  content: ReactNode
}

interface SettingsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  summary: ReactNode
  sandbox: boolean
  sections: Section[]
  initialSection?: string
  footer?: ReactNode
}

export function SettingsSheet({
  open,
  onOpenChange,
  title,
  summary,
  sandbox,
  sections,
  initialSection,
  footer,
}: SettingsSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mobile-settings mx-auto max-w-md gap-0 overflow-hidden rounded-t-2xl border-[#32404c] p-0"
      >
        <div className="ms-heading">
          <div className="flex items-center gap-2">
            <SheetTitle className="text-base font-semibold text-[#f0f5fa]">{title}</SheetTitle>
            <span className={sandbox ? 'ms-sandbox' : 'ms-live'}>
              {sandbox ? 'Sandbox' : 'Live'}
            </span>
          </div>
          <SheetDescription className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#a3b2c5]">
            {summary}
          </SheetDescription>
        </div>
        <Tabs defaultValue={initialSection ?? sections[0].label} className="min-h-0 flex-1 gap-0">
          <TabsList
            aria-label={title}
            className="h-11 w-full shrink-0 border-solid border-[#2b3541]"
          >
            {sections.map(({ label, icon: Icon }) => (
              <TabsTrigger
                key={label}
                value={label}
                className="gap-1.5 px-1 text-xs text-[#a3b2c5] data-[state=active]:text-[#64e3bf] data-[state=active]:after:bg-[#54dcb6]"
              >
                <Icon aria-hidden="true" />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          {sections.map(({ label, content }) => (
            <TabsContent
              key={label}
              value={label}
              className="ms-panel min-h-0 overflow-y-auto overscroll-contain"
            >
              {content}
            </TabsContent>
          ))}
        </Tabs>
        {footer}
      </SheetContent>
    </Sheet>
  )
}

interface RowProps {
  icon: LucideIcon
  label: string
  hint?: string
  value?: ReactNode
  disabled?: boolean
  onClick: () => void
}

export function ActionRow({ icon: Icon, label, hint, value, disabled, onClick }: RowProps) {
  return (
    <button type="button" className="ms-row" disabled={disabled} onClick={onClick}>
      <Icon aria-hidden="true" />
      <span className="flex-1">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {value != null && <span className="ms-value">{value}</span>}
      <ChevronRight aria-hidden="true" className="ms-arrow" />
    </button>
  )
}

export function SettingSwitch({
  icon: Icon,
  label,
  checked,
  onChange,
}: {
  icon: LucideIcon
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="ms-row"
    >
      <Icon aria-hidden="true" />
      <span className="flex-1">{label}</span>
      <span className="ms-track" aria-hidden="true" />
    </button>
  )
}

export function OneClickSetting({
  armed,
  onChange,
}: {
  armed: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="ms-row ms-arm" data-armed={armed}>
      <Zap aria-hidden="true" />
      <span className="flex-1">
        One-click trading<small>Buy buttons send orders immediately when on.</small>
      </span>
      <Switch aria-label="One-click trading" checked={armed} onCheckedChange={onChange} />
    </div>
  )
}

// Illustration only. Every palette uses the same candle positions for comparison.
const spot = [32, 24, 29, 21, 15, 21, 25, 17, 22, 13, 9, 15, 11, 18, 12, 7]
const option = [12, 19, 14, 22, 28, 19, 23, 31, 25, 18, 21, 14, 20, 11, 16, 9]

function CandlePreview({ theme, series = spot }: { theme: ScalpThemeId; series?: number[] }) {
  const colors = getScalpTheme(theme)
  return (
    <svg
      viewBox="0 0 120 40"
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ background: colors.background }}
    >
      <path
        d="M0 12H120 M0 26H120 M30 0V40 M60 0V40 M90 0V40"
        stroke={colors.grid}
        strokeWidth="0.8"
      />
      {series.slice(1).map((close, i) => {
        const open = series[i]
        const color = close < open ? colors.upColor : colors.downColor
        const x = 4 + i * 8
        return (
          <g key={x} stroke={color}>
            <path
              d={`M${x} ${Math.min(open, close) - 3}V${Math.max(open, close) + 3}`}
              strokeWidth="1.2"
            />
            <rect
              x={x - 2}
              y={Math.min(open, close)}
              width="4"
              height={Math.abs(open - close)}
              rx=".5"
              fill={color}
            />
          </g>
        )
      })}
    </svg>
  )
}

export function LayoutPicker({
  split,
  theme,
  onToggle,
}: {
  split: boolean
  theme: ScalpThemeId
  onToggle: () => void
}) {
  return (
    <fieldset className="ms-layouts" aria-label="Chart layout">
      {[false, true].map((two) => (
        <button
          key={String(two)}
          type="button"
          aria-pressed={two === split}
          onClick={() => {
            if (two !== split) onToggle()
          }}
        >
          <span className="ms-illustration">
            <CandlePreview theme={theme} />
            {two && <CandlePreview theme={theme} series={option} />}
          </span>
          <span className="ms-caption">
            {two ? 'Split charts' : 'Single chart'}
            <span>{split === two && <Check aria-hidden="true" size={11} strokeWidth={3} />}</span>
          </span>
        </button>
      ))}
    </fieldset>
  )
}

export function ThemeGallery({
  value,
  onChange,
}: {
  value: ScalpThemeId
  onChange: (id: ScalpThemeId) => void
}) {
  return (
    <fieldset aria-label="Chart theme">
      <legend className="ms-subtitle">Chart theme</legend>
      <div className="ms-themes">
        {SCALP_THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={value === t.id}
            onClick={() => onChange(t.id)}
          >
            <CandlePreview theme={t.id} />
            <span>{t.name}</span>
            {value === t.id && <Check size={14} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
