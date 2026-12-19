/**
 * Floating translucent toolbar shown inside a maximized Desktop scalper chart.
 * Keeps the entire viewport 100% chart while offering 2.a Rectangle, 2.b Vertical
 * Points Scale, 2.c Horizontal Line, 2.d Spot Auto-Entry placement, Undo/Clear, and Restore.
 */
import {
  ChevronRight,
  Crosshair,
  Eraser,
  Minimize2,
  Minus,
  MousePointer2,
  PencilRuler,
  RotateCcw,
  Ruler,
  Square,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import type { ScalpDrawTool } from '@/lib/scalpingDrawings'
import type { OptionType } from '@/types/scalping'

interface ChartDrawToolbarProps {
  title: string
  ltpText?: string
  activeTool: ScalpDrawTool
  onSelectTool: (tool: ScalpDrawTool) => void
  onUndo: () => void
  onClearDrawings: () => void
  onExitMaximize: () => void
  compact?: boolean
  isIndexPane?: boolean
  armedEntryOption?: OptionType | null
  onToggleArmEntry?: (opt: OptionType) => void
  onOpenEntryDialog?: () => void
  onOpenSpotTriggers?: () => void
  hasOpenPositions?: boolean
  pendingEntriesCount?: number
  activeSpotTriggersCount?: number
  showIndexLevels?: boolean
  onToggleIndexLevels?: () => void
  showOiProfile?: boolean
  onToggleOiProfile?: () => void
}

export function ChartDrawToolbar({
  title,
  ltpText,
  activeTool,
  onSelectTool,
  onUndo,
  onClearDrawings,
  onExitMaximize,
  compact = false,
  isIndexPane = false,
  armedEntryOption = null,
  onToggleArmEntry,
  onOpenEntryDialog,
  onOpenSpotTriggers,
  hasOpenPositions = false,
  pendingEntriesCount = 0,
  activeSpotTriggersCount = 0,
  showIndexLevels,
  onToggleIndexLevels,
  showOiProfile,
  onToggleOiProfile,
}: ChartDrawToolbarProps) {
  const [collapsed, setCollapsed] = useState(false)

  if (compact && collapsed) {
    return (
      <div className="pointer-events-auto absolute right-1.5 top-1 z-30 flex items-center gap-0.5 rounded-md border border-[#2D3137] bg-[#10141A]/85 px-1 py-0.5 shadow-xl backdrop-blur-md">
        <button
          type="button"
          title="Show drawing & entry toolbar"
          aria-label="Show toolbar"
          onClick={() => setCollapsed(false)}
          className={`inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10px] font-semibold ${
            activeTool !== null || armedEntryOption !== null
              ? 'bg-[#4EDEA3] text-[#002113]'
              : 'text-[#DFE2EB] hover:bg-[#262A31]'
          }`}
        >
          <PencilRuler className="h-3 w-3" />
          <span>Tools</span>
        </button>
        <button
          type="button"
          title="Exit fullscreen"
          aria-label="Exit fullscreen"
          onClick={onExitMaximize}
          className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#262A31] text-[#DFE2EB] hover:bg-[#353940]"
        >
          <Minimize2 className="h-3 w-3" />
        </button>
      </div>
    )
  }

  const iconCls = compact ? 'h-3 w-3' : 'h-3.5 w-3.5'
  const btnCls = (active: boolean) =>
    compact
      ? `inline-flex h-6 items-center justify-center gap-0.5 rounded px-1.5 text-[10px] font-medium transition-colors ${
          active ? 'bg-[#4EDEA3] text-[#002113] font-semibold' : 'text-[#DFE2EB] hover:bg-[#262A31]'
        }`
      : `inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
          active ? 'bg-[#4EDEA3] text-[#002113] font-semibold' : 'text-[#DFE2EB] hover:bg-[#262A31]'
        }`

  return (
    <div
      className={
        compact
          ? 'pointer-events-auto absolute right-1.5 top-1 z-30 flex max-w-[calc(100vw-12px)] flex-nowrap items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-md border border-[#2D3137] bg-[#10141A]/82 px-1 py-0.5 shadow-xl backdrop-blur-md'
          : 'pointer-events-auto absolute left-1/2 top-1.5 z-30 flex w-max max-w-[calc(100vw-12px)] -translate-x-1/2 flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap rounded-lg border border-[#2D3137] bg-[#10141A]/90 px-2 py-1 shadow-2xl backdrop-blur-md'
      }
    >
      {!compact && (
        <div className="flex items-center gap-1.5 border-r border-[#2D3137] pr-2 font-mono text-xs">
          <span className="font-bold text-[#DFE2EB]">{title}</span>
          {ltpText && <span className="font-semibold text-[#4EDEA3] tabular-nums">{ltpText}</span>}
        </div>
      )}

      <button
        type="button"
        title="Cursor / Drag lines (Esc)"
        onClick={() => onSelectTool(null)}
        className={btnCls(activeTool === null && armedEntryOption === null)}
      >
        <MousePointer2 className={iconCls} />
        {!compact && <span className="hidden sm:inline">Cursor</span>}
      </button>

      <button
        type="button"
        title="Draw Rectangle Zone"
        onClick={() => onSelectTool(activeTool === 'rectangle' ? null : 'rectangle')}
        className={btnCls(activeTool === 'rectangle')}
      >
        <Square className={iconCls} />
        {!compact && <span>Rect</span>}
      </button>

      <button
        type="button"
        title="Points Scale (vertical distance between 2 points)"
        onClick={() => onSelectTool(activeTool === 'vertical-points' ? null : 'vertical-points')}
        className={btnCls(activeTool === 'vertical-points')}
      >
        <Ruler className={iconCls} />
        <span>Pts</span>
      </button>

      <button
        type="button"
        title="Horizontal Line (Alt+H)"
        onClick={() => onSelectTool(activeTool === 'horizontal-line' ? null : 'horizontal-line')}
        className={btnCls(activeTool === 'horizontal-line')}
      >
        <Minus className={iconCls} />
        {!compact && <span>H-Line</span>}
      </button>

      <button
        type="button"
        title="Eraser (click a drawing to remove)"
        onClick={() => onSelectTool(activeTool === 'eraser' ? null : 'eraser')}
        className={btnCls(activeTool === 'eraser')}
      >
        <Eraser className={iconCls} />
      </button>

      <button
        type="button"
        title="Undo last drawing"
        onClick={onUndo}
        className={
          compact
            ? 'inline-flex h-6 items-center rounded px-1 text-[#86948A] hover:bg-[#262A31] hover:text-[#DFE2EB]'
            : 'inline-flex items-center rounded px-1.5 py-1 text-[#86948A] hover:bg-[#262A31] hover:text-[#DFE2EB]'
        }
      >
        <RotateCcw className={iconCls} />
      </button>

      <button
        type="button"
        title="Clear all drawings on this chart"
        onClick={onClearDrawings}
        className={
          compact
            ? 'inline-flex h-6 items-center rounded px-1 text-[#86948A] hover:bg-[#410002] hover:text-[#FFB4AB]'
            : 'inline-flex items-center rounded px-1.5 py-1 text-[#86948A] hover:bg-[#410002] hover:text-[#FFB4AB]'
        }
      >
        <Trash2 className={iconCls} />
      </button>

      {isIndexPane && (
        <div
          className={`flex items-center border-l border-[#2D3137] ${
            compact ? 'gap-0.5 pl-1' : 'gap-1 pl-2'
          }`}
        >
          <button
            type="button"
            title="Click anywhere on Index chart to drop a Buy ATM CE auto-entry + Pre-SL/TP"
            onClick={() => onToggleArmEntry?.('CE')}
            className={`inline-flex items-center gap-0.5 rounded font-mono font-bold transition-colors ${
              compact ? 'h-6 px-1.5 text-[10px]' : 'gap-1 px-2 py-1 text-[11px]'
            } ${
              armedEntryOption === 'CE'
                ? 'bg-[#10B981] text-[#002113] ring-1 ring-[#4EDEA3]'
                : 'border border-[#10B981]/50 bg-[#003824]/70 text-[#4EDEA3] hover:bg-[#003824]'
            }`}
          >
            {!compact && <Crosshair className="h-3 w-3" />}
            <span>
              {armedEntryOption === 'CE'
                ? compact
                  ? 'Tap…'
                  : 'Click Chart…'
                : compact
                  ? '+CE'
                  : '+ CE Line'}
            </span>
          </button>
          <button
            type="button"
            title="Click anywhere on Index chart to drop a Buy ATM PE auto-entry + Pre-SL/TP"
            onClick={() => onToggleArmEntry?.('PE')}
            className={`inline-flex items-center gap-0.5 rounded font-mono font-bold transition-colors ${
              compact ? 'h-6 px-1.5 text-[10px]' : 'gap-1 px-2 py-1 text-[11px]'
            } ${
              armedEntryOption === 'PE'
                ? 'bg-[#EF4444] text-white ring-1 ring-[#FFB4AB]'
                : 'border border-[#EF4444]/50 bg-[#410002]/70 text-[#FFB4AB] hover:bg-[#93000A]'
            }`}
          >
            {!compact && <Crosshair className="h-3 w-3" />}
            <span>
              {armedEntryOption === 'PE'
                ? compact
                  ? 'Tap…'
                  : 'Click Chart…'
                : compact
                  ? '+PE'
                  : '+ PE Line'}
            </span>
          </button>
          <button
            type="button"
            title="Configure pending Spot Auto-Entry lines"
            onClick={onOpenEntryDialog}
            className={`rounded border border-[#2D3137] bg-[#1C2026] font-mono font-semibold text-[#38BDF8] hover:bg-[#262A31] ${
              compact ? 'h-6 px-1.5 text-[10px]' : 'px-2 py-1 text-[10px]'
            }`}
          >
            {compact ? 'Ent' : 'Entry'}
            {pendingEntriesCount > 0 ? `(${pendingEntriesCount})` : ''}
          </button>
          {hasOpenPositions && (
            <button
              type="button"
              title="Set Spot SL/TP for open positions"
              onClick={onOpenSpotTriggers}
              className={`rounded border border-[#4EDEA3]/50 bg-[#003824]/70 font-mono font-semibold text-[#4EDEA3] hover:bg-[#003824] ${
                compact ? 'h-6 px-1.5 text-[10px]' : 'px-2 py-1 text-[10px]'
              }`}
            >
              {compact ? 'Spot' : 'Spot SL/TP'}
              {activeSpotTriggersCount > 0 ? `(${activeSpotTriggersCount})` : ''}
            </button>
          )}
          {onToggleIndexLevels && (
            <button
              type="button"
              aria-pressed={Boolean(showIndexLevels)}
              title="Toggle 00/50 vertical scale levels & daily +/-50/+/-100 point lines"
              onClick={onToggleIndexLevels}
              className={`rounded border font-mono font-semibold transition-colors ${
                compact ? 'h-6 px-1.5 text-[10px]' : 'px-2 py-1 text-[10px]'
              } ${
                showIndexLevels
                  ? 'border-[#94A3B8]/60 bg-[#1E293B] text-[#E2E8F0]'
                  : 'border-[#2D3137] bg-[#1C2026] text-[#86948A]'
              }`}
            >
              50s
            </button>
          )}
          {onToggleOiProfile && (
            <button
              type="button"
              aria-pressed={Boolean(showOiProfile)}
              title="Toggle live Call/Put OI bars + OI Support & Resistance (15s refresh)"
              onClick={onToggleOiProfile}
              className={`rounded border font-mono font-semibold transition-colors ${
                compact ? 'h-6 px-1.5 text-[10px]' : 'px-2 py-1 text-[10px]'
              } ${
                showOiProfile
                  ? 'border-[#38BDF8]/60 bg-[#0C2D48] text-[#7DD3FC]'
                  : 'border-[#2D3137] bg-[#1C2026] text-[#86948A]'
              }`}
            >
              OI
            </button>
          )}
        </div>
      )}

      <div
        className={`flex items-center border-l border-[#2D3137] ${
          compact ? 'gap-0.5 pl-1' : 'pl-1.5'
        }`}
      >
        {compact && (
          <button
            type="button"
            title="Hide toolbar"
            aria-label="Hide toolbar"
            onClick={() => setCollapsed(true)}
            className="inline-flex h-6 w-5 items-center justify-center rounded text-[#86948A] hover:bg-[#262A31] hover:text-[#DFE2EB]"
          >
            <ChevronRight className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          title="Restore layout (Esc)"
          aria-label="Exit fullscreen"
          onClick={onExitMaximize}
          className={
            compact
              ? 'inline-flex h-6 w-6 items-center justify-center rounded bg-[#262A31] text-[#DFE2EB] hover:bg-[#353940]'
              : 'inline-flex items-center gap-1 rounded bg-[#262A31] px-2 py-1 text-[11px] font-semibold text-[#DFE2EB] hover:bg-[#353940]'
          }
        >
          <Minimize2 className={iconCls} />
          {!compact && <span className="hidden sm:inline">Exit</span>}
        </button>
      </div>
    </div>
  )
}
