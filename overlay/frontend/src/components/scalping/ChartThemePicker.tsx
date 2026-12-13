import { Palette } from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getScalpTheme, SCALP_THEMES, type ScalpThemeId } from '@/lib/scalpingThemes'

function ThemeSwatch({
  theme,
  active,
  compact = false,
  onSelect,
}: {
  theme: (typeof SCALP_THEMES)[number]
  active: boolean
  compact?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      title={`${theme.name} — ${theme.hint}`}
      className={`flex items-center gap-2 rounded border px-2 py-1.5 text-left transition-colors ${
        active
          ? 'border-[#4EDEA3] bg-[#3C4A42]/45 text-[#DFE2EB]'
          : 'border-[#2D3137] bg-[#10141A] text-[#BBCABF] hover:border-[#4EDEA3]/40 hover:bg-[#1C2026]'
      }`}
    >
      <span
        className="flex h-5 w-7 shrink-0 items-center justify-center gap-0.5 rounded-sm border border-white/15 px-1"
        style={{ backgroundColor: theme.background }}
      >
        <span className="h-3 w-1.5 rounded-[1px]" style={{ backgroundColor: theme.upColor }} />
        <span className="h-2.5 w-1.5 rounded-[1px]" style={{ backgroundColor: theme.downColor }} />
      </span>
      {!compact && (
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[11px] font-semibold leading-tight text-[#DFE2EB]">
            {theme.name}
          </span>
          <span className="block truncate text-[10px] leading-tight text-[#86948A]">
            {theme.hint}
          </span>
        </span>
      )}
    </button>
  )
}

interface ChartThemePickerProps {
  value: ScalpThemeId
  onChange: (id: ScalpThemeId) => void
  /** Render as a direct grid instead of a popover trigger button. */
  inline?: boolean
  compactTrigger?: boolean
}

export function ChartThemePicker({
  value,
  onChange,
  inline = false,
  compactTrigger = false,
}: ChartThemePickerProps) {
  const [open, setOpen] = useState(false)
  const current = getScalpTheme(value)

  if (inline) {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        {SCALP_THEMES.map((t) => (
          <ThemeSwatch
            key={t.id}
            theme={t}
            active={t.id === value}
            onSelect={() => onChange(t.id)}
          />
        ))}
      </div>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={`Chart theme: ${current.name}`}
          aria-label="Chart color theme"
          className="inline-flex h-7 items-center gap-1.5 rounded border border-[#2D3137] bg-[#10141A] px-2 font-mono text-[11px] font-semibold text-[#DFE2EB] transition-colors hover:border-[#4EDEA3]/50 hover:bg-[#1C2026]"
        >
          <span
            className="inline-flex h-3.5 w-4 items-center justify-center gap-0.5 rounded-[2px] border border-white/15"
            style={{ backgroundColor: current.background }}
          >
            <span className="h-2 w-1 rounded-[1px]" style={{ backgroundColor: current.upColor }} />
            <span
              className="h-1.5 w-1 rounded-[1px]"
              style={{ backgroundColor: current.downColor }}
            />
          </span>
          {!compactTrigger && <span className="hidden lg:inline">{current.name}</span>}
          {compactTrigger && <Palette className="h-3 w-3 text-[#86948A]" />}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-64 space-y-2 border-[#2D3137] bg-[#181C22] p-2.5 text-[#DFE2EB]"
      >
        <div className="flex items-center justify-between px-0.5">
          <span className="text-xs font-semibold text-[#DFE2EB]">Chart Candle Themes</span>
          <span className="font-mono text-[10px] text-[#86948A]">6 palettes</span>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {SCALP_THEMES.map((t) => (
            <ThemeSwatch
              key={t.id}
              theme={t}
              active={t.id === value}
              onSelect={() => {
                onChange(t.id)
                setOpen(false)
              }}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
