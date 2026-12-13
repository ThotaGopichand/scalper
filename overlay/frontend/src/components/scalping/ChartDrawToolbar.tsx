/**
 * Floating translucent toolbar shown inside a maximized Desktop scalper chart.
 * Keeps the entire viewport 100% chart while offering 2.a Rectangle, 2.b Vertical
 * Points Scale, 2.c Horizontal Line, 2.d Spot Auto-Entry placement, Undo/Clear, and Restore.
 */
import {
  Crosshair,
  Eraser,
  Minimize2,
  Minus,
  MousePointer2,
  RotateCcw,
  Ruler,
  Square,
  Trash2,
} from 'lucide-react'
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
  isIndexPane?: boolean
  armedEntryOption?: OptionType | null
  onToggleArmEntry?: (opt: OptionType) => void
  onOpenEntryDialog?: () => void
  onOpenSpotTriggers?: () => void
  hasOpenPositions?: boolean
  pendingEntriesCount?: number
  activeSpotTriggersCount?: number
}

export function ChartDrawToolbar({
  title,
  ltpText,
  activeTool,
  onSelectTool,
  onUndo,
  onClearDrawings,
  onExitMaximize,
  isIndexPane = false,
  armedEntryOption = null,
  onToggleArmEntry,
  onOpenEntryDialog,
  onOpenSpotTriggers,
  hasOpenPositions = false,
  pendingEntriesCount = 0,
  activeSpotTriggersCount = 0,
}: ChartDrawToolbarProps) {
  const btnCls = (active: boolean) =>
    `inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
      active ? 'bg-[#4EDEA3] text-[#002113] font-semibold' : 'text-[#DFE2EB] hover:bg-[#262A31]'
    }`

  return (
    <div className="pointer-events-auto absolute left-1/2 top-1.5 z-30 flex max-w-[calc(100vw-12px)] -translate-x-1/2 flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap rounded-lg border border-[#2D3137] bg-[#10141A]/90 px-2 py-1 shadow-2xl backdrop-blur-md md:flex-wrap md:overflow-visible">
      <div className="flex items-center gap-1.5 border-r border-[#2D3137] pr-2 font-mono text-xs">
        <span className="font-bold text-[#DFE2EB]">{title}</span>
        {ltpText && <span className="font-semibold text-[#4EDEA3] tabular-nums">{ltpText}</span>}
      </div>

      <button
        type="button"
        title="Cursor / Drag lines (Esc)"
        onClick={() => onSelectTool(null)}
        className={btnCls(activeTool === null && armedEntryOption === null)}
      >
        <MousePointer2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Cursor</span>
      </button>

      <button
        type="button"
        title="Draw Rectangle Zone"
        onClick={() => onSelectTool(activeTool === 'rectangle' ? null : 'rectangle')}
        className={btnCls(activeTool === 'rectangle')}
      >
        <Square className="h-3.5 w-3.5" />
        <span>Rect</span>
      </button>

      <button
        type="button"
        title="Points Scale (vertical distance between 2 points)"
        onClick={() => onSelectTool(activeTool === 'vertical-points' ? null : 'vertical-points')}
        className={btnCls(activeTool === 'vertical-points')}
      >
        <Ruler className="h-3.5 w-3.5" />
        <span>Pts</span>
      </button>

      <button
        type="button"
        title="Horizontal Line (Alt+H)"
        onClick={() => onSelectTool(activeTool === 'horizontal-line' ? null : 'horizontal-line')}
        className={btnCls(activeTool === 'horizontal-line')}
      >
        <Minus className="h-3.5 w-3.5" />
        <span>H-Line</span>
      </button>

      <button
        type="button"
        title="Eraser (click a drawing to remove)"
        onClick={() => onSelectTool(activeTool === 'eraser' ? null : 'eraser')}
        className={btnCls(activeTool === 'eraser')}
      >
        <Eraser className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        title="Undo last drawing"
        onClick={onUndo}
        className="inline-flex items-center rounded px-1.5 py-1 text-[#86948A] hover:bg-[#262A31] hover:text-[#DFE2EB]"
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        title="Clear all drawings on this chart"
        onClick={onClearDrawings}
        className="inline-flex items-center rounded px-1.5 py-1 text-[#86948A] hover:bg-[#410002] hover:text-[#FFB4AB]"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {isIndexPane && (
        <div className="flex items-center gap-1 border-l border-[#2D3137] pl-2">
          <button
            type="button"
            title="Click anywhere on Index chart to drop a Buy ATM CE auto-entry + Pre-SL/TP"
            onClick={() => onToggleArmEntry?.('CE')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] font-bold transition-colors ${
              armedEntryOption === 'CE'
                ? 'bg-[#10B981] text-[#002113] ring-2 ring-[#4EDEA3]'
                : 'border border-[#10B981]/50 bg-[#003824]/70 text-[#4EDEA3] hover:bg-[#003824]'
            }`}
          >
            <Crosshair className="h-3 w-3" />
            <span>{armedEntryOption === 'CE' ? 'Click Chart…' : '+ CE Line'}</span>
          </button>
          <button
            type="button"
            title="Click anywhere on Index chart to drop a Buy ATM PE auto-entry + Pre-SL/TP"
            onClick={() => onToggleArmEntry?.('PE')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] font-bold transition-colors ${
              armedEntryOption === 'PE'
                ? 'bg-[#EF4444] text-white ring-2 ring-[#FFB4AB]'
                : 'border border-[#EF4444]/50 bg-[#410002]/70 text-[#FFB4AB] hover:bg-[#93000A]'
            }`}
          >
            <Crosshair className="h-3 w-3" />
            <span>{armedEntryOption === 'PE' ? 'Click Chart…' : '+ PE Line'}</span>
          </button>
          <button
            type="button"
            title="Configure pending Spot Auto-Entry lines"
            onClick={onOpenEntryDialog}
            className="rounded border border-[#2D3137] bg-[#1C2026] px-2 py-1 font-mono text-[10px] font-semibold text-[#38BDF8] hover:bg-[#262A31]"
          >
            Entry{pendingEntriesCount > 0 ? ` (${pendingEntriesCount})` : ''}
          </button>
          {hasOpenPositions && (
            <button
              type="button"
              title="Set Spot SL/TP for open positions"
              onClick={onOpenSpotTriggers}
              className="rounded border border-[#4EDEA3]/50 bg-[#003824]/70 px-2 py-1 font-mono text-[10px] font-semibold text-[#4EDEA3] hover:bg-[#003824]"
            >
              Spot SL/TP{activeSpotTriggersCount > 0 ? ` (${activeSpotTriggersCount})` : ''}
            </button>
          )}
        </div>
      )}

      <div className="border-l border-[#2D3137] pl-1.5">
        <button
          type="button"
          title="Restore layout (Esc)"
          onClick={onExitMaximize}
          className="inline-flex items-center gap-1 rounded bg-[#262A31] px-2 py-1 text-[11px] font-semibold text-[#DFE2EB] hover:bg-[#353940]"
        >
          <Minimize2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Exit</span>
        </button>
      </div>
    </div>
  )
}
