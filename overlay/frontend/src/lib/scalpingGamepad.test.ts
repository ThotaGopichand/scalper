import { describe, expect, it } from 'vitest'
import {
  cycleInstrumentSlot,
  DEFAULT_GAMEPAD_BINDINGS,
  formatGamepadButton,
  isActionAllowedWhenMuted,
} from './scalpingGamepad'

describe('scalpingGamepad', () => {
  it('exposes expected L1/R1 default bindings', () => {
    expect(DEFAULT_GAMEPAD_BINDINGS[0]).toBe('flip_side')
    expect(DEFAULT_GAMEPAD_BINDINGS[1]).toBe('exit_pe')
    expect(DEFAULT_GAMEPAD_BINDINGS[2]).toBe('exit_ce')
    expect(DEFAULT_GAMEPAD_BINDINGS[3]).toBe('exit_all')
    expect(DEFAULT_GAMEPAD_BINDINGS[4]).toBe('buy_ce')
    expect(DEFAULT_GAMEPAD_BINDINGS[5]).toBe('buy_pe')
    expect(DEFAULT_GAMEPAD_BINDINGS[8]).toBe('toggle_positions')
    expect(DEFAULT_GAMEPAD_BINDINGS[9]).toBe('toggle_arm')
    expect(DEFAULT_GAMEPAD_BINDINGS[10]).toBe('align_charts')
    expect(DEFAULT_GAMEPAD_BINDINGS[11]).toBe('cycle_drawer_tab')
    expect(DEFAULT_GAMEPAD_BINDINGS[12]).toBe('lots_inc')
    expect(DEFAULT_GAMEPAD_BINDINGS[13]).toBe('lots_dec')
    expect(DEFAULT_GAMEPAD_BINDINGS[14]).toBe('prev_slot')
    expect(DEFAULT_GAMEPAD_BINDINGS[15]).toBe('next_slot')
  })

  it('keeps emergency exits and non-order UI actions active even when controller is muted', () => {
    expect(isActionAllowedWhenMuted('exit_all')).toBe(true)
    expect(isActionAllowedWhenMuted('exit_ce')).toBe(true)
    expect(isActionAllowedWhenMuted('exit_pe')).toBe(true)
    expect(isActionAllowedWhenMuted('toggle_arm')).toBe(true)
    expect(isActionAllowedWhenMuted('toggle_positions')).toBe(true)
    expect(isActionAllowedWhenMuted('cycle_drawer_tab')).toBe(true)
    expect(isActionAllowedWhenMuted('open_capital_tab')).toBe(true)
    expect(isActionAllowedWhenMuted('align_charts')).toBe(true)
    expect(isActionAllowedWhenMuted('buy_ce')).toBe(false)
    expect(isActionAllowedWhenMuted('buy_pe')).toBe(false)
    expect(isActionAllowedWhenMuted('flip_side')).toBe(false)
  })

  it('formats standard and custom button indices', () => {
    expect(formatGamepadButton(4)).toBe('L1 / LB (#4)')
    expect(formatGamepadButton(15)).toBe('D-Pad Right (#15)')
    expect(formatGamepadButton(21)).toBe('Button #21')
  })

  it('cycles instrument slots forward and backward with wrap-around', () => {
    expect(cycleInstrumentSlot('NIFTY', 1)).toEqual({ underlying: 'BANKNIFTY', exchange: 'NFO' })
    expect(cycleInstrumentSlot('NIFTY', -1)).toEqual({ underlying: 'SENSEX', exchange: 'BFO' })
    expect(cycleInstrumentSlot('SENSEX', 1)).toEqual({ underlying: 'NIFTY', exchange: 'NFO' })
  })
})
