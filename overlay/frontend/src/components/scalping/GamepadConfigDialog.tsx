import { Gamepad2, Plus, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  formatGamepadButton,
  GAMEPAD_ACTIONS,
  type GamepadActionId,
  type GamepadBindings,
  getGamepadActionMeta,
} from '@/lib/scalpingGamepad'

interface GamepadConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connected: boolean
  controllerName: string
  lastButtonIndex: number | null
  controllerArmed: boolean
  onControllerArmedChange: (armed: boolean) => void
  bindings: GamepadBindings
  onUpdateBinding: (buttonIndex: number, action: GamepadActionId) => void
  onRemoveBinding: (buttonIndex: number) => void
  onResetDefaults: () => void
  capturingAction: GamepadActionId | null
  onCapturingActionChange: (action: GamepadActionId | null) => void
}

export function GamepadConfigDialog({
  open,
  onOpenChange,
  connected,
  controllerName,
  lastButtonIndex,
  controllerArmed,
  onControllerArmedChange,
  bindings,
  onUpdateBinding,
  onRemoveBinding,
  onResetDefaults,
  capturingAction,
  onCapturingActionChange,
}: GamepadConfigDialogProps) {
  const [pendingAction, setPendingAction] = useState<GamepadActionId>('buy_ce')

  const entries = Object.entries(bindings)
    .map(([k, v]) => [Number(k), v] as const)
    .sort((a, b) => a[0] - b[0])

  const startCapture = () => {
    onCapturingActionChange(pendingAction)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCapturingActionChange(null)
        onOpenChange(next)
      }}
    >
      <DialogContent className="st-panel max-h-[88vh] max-w-lg overflow-hidden border-[#2D3137] bg-[#181C22] text-[#DFE2EB] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[#DFE2EB]">
            <Gamepad2 className="h-4 w-4 text-[#4EDEA3]" />
            Controller Bindings
          </DialogTitle>
          <DialogDescription className="text-xs text-[#86948A]">
            {connected
              ? `Connected: ${controllerName}`
              : 'No controller detected — plug in USB/Bluetooth gamepad and press any button.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between rounded border border-[#2D3137] bg-[#10141A] px-3 py-2">
          <div>
            <div className="text-xs font-semibold text-[#DFE2EB]">
              Controller Input ({controllerArmed ? 'ARMED' : 'MUTED'})
            </div>
            <div className="text-[11px] text-[#86948A]">
              Exits (Exit CE / PE / All) stay active even when muted. Press Start (#9) to toggle.
            </div>
          </div>
          <Switch checked={controllerArmed} onCheckedChange={onControllerArmedChange} />
        </div>

        {lastButtonIndex != null && (
          <div className="text-[11px] font-mono text-[#86948A]">
            Last pressed:{' '}
            <span className="text-[#4EDEA3]">{formatGamepadButton(lastButtonIndex)}</span>
          </div>
        )}

        <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
          {entries.map(([btnIdx, actionId]) => {
            const meta = getGamepadActionMeta(actionId)
            return (
              <div
                key={btnIdx}
                className="flex items-center justify-between gap-2 rounded border border-[#2D3137] bg-[#1C2026] px-2.5 py-1.5"
              >
                <span className="min-w-[130px] font-mono text-xs text-[#DFE2EB]">
                  {formatGamepadButton(btnIdx)}
                </span>
                <Select
                  value={actionId}
                  onValueChange={(v) => onUpdateBinding(btnIdx, v as GamepadActionId)}
                >
                  <SelectTrigger className="h-7 flex-1 border-[#2D3137] bg-[#10141A] text-xs text-[#DFE2EB]">
                    <SelectValue>{meta.label}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                    {GAMEPAD_ACTIONS.map((a) => (
                      <SelectItem key={a.id} value={a.id} className="text-xs">
                        {a.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  onClick={() => onRemoveBinding(btnIdx)}
                  aria-label={`Remove ${formatGamepadButton(btnIdx)}`}
                  className="rounded p-1 text-[#86948A] hover:bg-[#262A31] hover:text-[#EF4444]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
          {entries.length === 0 && (
            <div className="py-6 text-center text-xs text-[#86948A]">
              No controller buttons bound. Add one below or reset defaults.
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-[#2D3137] pt-3">
          {capturingAction ? (
            <div className="flex items-center justify-between rounded border border-[#4EDEA3] bg-[#10141A] px-3 py-2 text-xs">
              <span>
                Press any button on your controller to bind{' '}
                <strong className="text-[#4EDEA3]">
                  {getGamepadActionMeta(capturingAction).label}
                </strong>
                …
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onCapturingActionChange(null)}
                className="h-6 px-2 text-xs"
              >
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Select
                value={pendingAction}
                onValueChange={(v) => setPendingAction(v as GamepadActionId)}
              >
                <SelectTrigger className="h-8 flex-1 border-[#2D3137] bg-[#10141A] text-xs text-[#DFE2EB]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-[#2D3137] bg-[#181C22] text-[#DFE2EB]">
                  {GAMEPAD_ACTIONS.map((a) => (
                    <SelectItem key={a.id} value={a.id} className="text-xs">
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                onClick={startCapture}
                className="h-8 gap-1 bg-[#10B981] text-xs font-semibold text-[#002113] hover:bg-[#4EDEA3]"
              >
                <Plus className="h-3.5 w-3.5" />
                Bind controller button
              </Button>
            </div>
          )}

          <div className="flex justify-between">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onResetDefaults}
              className="h-7 gap-1 border-[#2D3137] bg-[#10141A] text-xs text-[#DFE2EB] hover:bg-[#262A31]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset L1/R1 defaults
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              className="h-7 bg-[#262A31] text-xs text-[#DFE2EB] hover:bg-[#31353C]"
            >
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
