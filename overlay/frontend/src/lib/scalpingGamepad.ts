/**
 * Pure gamepad binding & instrument-slot definitions for the /scalping terminal.
 *
 * Kept framework-agnostic so button formatting, persistence, mute safety, and
 * slot cycling can be unit-tested independently of the browser Gamepad API.
 */

export type GamepadActionId =
  | 'flip_side'
  | 'exit_pe'
  | 'exit_ce'
  | 'exit_all'
  | 'buy_ce'
  | 'buy_pe'
  | 'toggle_arm'
  | 'lots_inc'
  | 'lots_dec'
  | 'prev_slot'
  | 'next_slot'
  | 'toggle_positions'
  | 'cycle_drawer_tab'
  | 'open_capital_tab'
  | 'align_charts'

export type GamepadBindings = Record<number, GamepadActionId>

export interface GamepadActionMeta {
  id: GamepadActionId
  label: string
  category: 'entry' | 'exit' | 'control'
}

export interface InstrumentSlot {
  underlying: string
  exchange: 'NFO' | 'BFO'
}

export const GAMEPAD_BINDINGS_STORAGE_KEY = 'scalping.gamepad.bindings.v1'
export const GAMEPAD_ARMED_STORAGE_KEY = 'scalping.gamepad.armed.v1'

export const GAMEPAD_ACTIONS: readonly GamepadActionMeta[] = [
  { id: 'flip_side', label: 'Flip Open Side (CE <-> PE)', category: 'entry' },
  { id: 'exit_pe', label: 'Exit Puts (PE)', category: 'exit' },
  { id: 'exit_ce', label: 'Exit Calls (CE)', category: 'exit' },
  { id: 'exit_all', label: 'Exit All Open Legs', category: 'exit' },
  { id: 'buy_ce', label: 'Buy Call (CE)', category: 'entry' },
  { id: 'buy_pe', label: 'Buy Put (PE)', category: 'entry' },
  { id: 'toggle_arm', label: 'Arm / Mute Controller', category: 'control' },
  { id: 'lots_inc', label: 'Active Lots +1', category: 'control' },
  { id: 'lots_dec', label: 'Active Lots -1', category: 'control' },
  { id: 'prev_slot', label: 'Previous Instrument Slot', category: 'control' },
  { id: 'next_slot', label: 'Next Instrument Slot', category: 'control' },
  { id: 'toggle_positions', label: 'Toggle Positions Drawer', category: 'control' },
  { id: 'cycle_drawer_tab', label: 'Cycle Drawer Tabs (Pos/Ord/Trd/Cap)', category: 'control' },
  { id: 'open_capital_tab', label: 'Open Capital & Charges Tab', category: 'control' },
  { id: 'align_charts', label: 'Align All Charts to Latest', category: 'control' },
] as const

export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindings = {
  0: 'flip_side',
  1: 'exit_pe',
  2: 'exit_ce',
  3: 'exit_all',
  4: 'buy_ce',
  5: 'buy_pe',
  8: 'toggle_positions',
  9: 'toggle_arm',
  10: 'align_charts',
  11: 'cycle_drawer_tab',
  12: 'lots_inc',
  13: 'lots_dec',
  14: 'prev_slot',
  15: 'next_slot',
}

export const DEFAULT_INSTRUMENT_SLOTS: readonly InstrumentSlot[] = [
  { underlying: 'NIFTY', exchange: 'NFO' },
  { underlying: 'BANKNIFTY', exchange: 'NFO' },
  { underlying: 'FINNIFTY', exchange: 'NFO' },
  { underlying: 'MIDCPNIFTY', exchange: 'NFO' },
  { underlying: 'SENSEX', exchange: 'BFO' },
] as const

// Emergency risk exits and arm toggle always execute even while muted.
const ALWAYS_ACTIVE_WHEN_MUTED = new Set<GamepadActionId>([
  'exit_all',
  'exit_ce',
  'exit_pe',
  'toggle_arm',
  'lots_inc',
  'lots_dec',
  'prev_slot',
  'next_slot',
  'toggle_positions',
  'cycle_drawer_tab',
  'open_capital_tab',
  'align_charts',
])

const VALID_ACTIONS = new Set<GamepadActionId>(GAMEPAD_ACTIONS.map((a) => a.id))

const BUTTON_NAMES: Record<number, string> = {
  0: 'A / Cross',
  1: 'B / Circle',
  2: 'X / Square',
  3: 'Y / Triangle',
  4: 'L1 / LB',
  5: 'R1 / RB',
  6: 'L2 / LT',
  7: 'R2 / RT',
  8: 'Select / Share',
  9: 'Start / Menu',
  10: 'L3',
  11: 'R3',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'Home / Guide',
}

export function formatGamepadButton(index: number): string {
  const name = BUTTON_NAMES[index]
  return name ? `${name} (#${index})` : `Button #${index}`
}

export function getGamepadActionMeta(action: GamepadActionId): GamepadActionMeta {
  return GAMEPAD_ACTIONS.find((a) => a.id === action) ?? GAMEPAD_ACTIONS[0]
}

export function isActionAllowedWhenMuted(action: GamepadActionId): boolean {
  return ALWAYS_ACTIVE_WHEN_MUTED.has(action)
}

export function cycleInstrumentSlot(
  currentUnderlying: string,
  delta: -1 | 1,
  slots: readonly InstrumentSlot[] = DEFAULT_INSTRUMENT_SLOTS
): InstrumentSlot {
  const idx = slots.findIndex(
    (s) => s.underlying.toUpperCase() === currentUnderlying.trim().toUpperCase()
  )
  if (idx < 0) return delta > 0 ? slots[0] : slots[slots.length - 1]
  const next = (idx + delta + slots.length) % slots.length
  return slots[next]
}

export function loadGamepadBindings(): GamepadBindings {
  try {
    const raw = localStorage.getItem(GAMEPAD_BINDINGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_GAMEPAD_BINDINGS }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: GamepadBindings = {}
    for (const [k, v] of Object.entries(parsed)) {
      const idx = Number(k)
      if (
        Number.isInteger(idx) &&
        idx >= 0 &&
        typeof v === 'string' &&
        VALID_ACTIONS.has(v as GamepadActionId)
      ) {
        out[idx] = v as GamepadActionId
      }
    }
    return Object.keys(out).length > 0 ? out : { ...DEFAULT_GAMEPAD_BINDINGS }
  } catch {
    return { ...DEFAULT_GAMEPAD_BINDINGS }
  }
}

export function saveGamepadBindings(bindings: GamepadBindings): void {
  try {
    localStorage.setItem(GAMEPAD_BINDINGS_STORAGE_KEY, JSON.stringify(bindings))
  } catch {
    // ignore storage failures
  }
}

export function loadControllerArmed(): boolean {
  try {
    const raw = localStorage.getItem(GAMEPAD_ARMED_STORAGE_KEY)
    return raw == null ? true : raw === '1'
  } catch {
    return true
  }
}

export function saveControllerArmed(armed: boolean): void {
  try {
    localStorage.setItem(GAMEPAD_ARMED_STORAGE_KEY, armed ? '1' : '0')
  } catch {
    // ignore storage failures
  }
}
