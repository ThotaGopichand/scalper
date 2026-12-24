import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  ArmButton,
  CommandMenu,
  SizeControl,
  StrikePicker,
  SessionReview,
  money,
} from './WorkspaceTools'

describe('scalper workspace', () => {
  it('keeps arming off when locked, but still allows disarming', () => {
    const change = vi.fn()
    const { rerender } = render(<ArmButton armed={false} locked onChange={change} />)
    fireEvent.click(screen.getByRole('button'))
    expect(change).not.toHaveBeenCalled()
    rerender(<ArmButton armed locked onChange={change} />)
    fireEvent.click(screen.getByRole('button'))
    expect(change).toHaveBeenCalledWith(false)
  })
  it('enforces size limits for presets and step buttons', () => {
    const change = vi.fn()
    render(<SizeControl value={1} max={2} lot={65} onChange={change} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decrease lots' }))
    fireEvent.click(screen.getByRole('button', { name: '5' }))
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    expect(change).toHaveBeenCalledTimes(1)
    expect(change).toHaveBeenCalledWith(2)
    expect(screen.getByText('65 qty')).toBeTruthy()
  })
  it('navigates workspace actions by keyboard and respects disabled entries', () => {
    const run = vi.fn(),
      close = vi.fn(),
      disabled = vi.fn()
    render(
      <CommandMenu
        open
        close={close}
        actions={[
          { label: 'Unavailable', disabled: true, run: disabled },
          { label: 'Session', run },
        ]}
      />
    )
    const search = screen.getByRole('textbox')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(disabled).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(close).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledOnce()
  })
  it('filters strikes and selects either leg or both without allowing a missing contract', () => {
    const select = vi.fn(),
      close = vi.fn()
    const chain = [100, 150, 200].map((strike) => ({
      strike,
      ce: { symbol: 'call', label: '', ltp: 15 },
      pe: { symbol: 'put', label: '', exists: strike !== 100 },
    }))
    render(
      <StrikePicker
        open
        chain={chain}
        select={select}
        close={close}
        call="150"
        put="150"
        underlying="NIFTY"
        expiry="31DEC26"
        exchange="NFO"
        getTick={() => undefined}
      />
    )
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    click('Select 100 PE')
    click('Select both 100')
    expect(select).not.toHaveBeenCalled()
    click('Select 100 CE')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '200' } })
    expect(screen.queryByRole('button', { name: 'Select 150 CE' })).toBeNull()
    click('Select both 200')
    expect(select.mock.calls).toEqual([
      ['100', 'CE'],
      ['200', 'both'],
    ])
    expect(close).toHaveBeenCalledTimes(2)
  })
  it('disables export for an empty session and preserves currency quote precision', () => {
    render(
      <SessionReview open close={vi.fn()} mode="analyze" positions={[]} trades={[]} risk={null} />
    )
    expect(screen.getByRole('button', { name: 'Fills CSV' }).hasAttribute('disabled')).toBe(true)
    expect(money(94.4625, 4)).toBe('₹94.4625')
  })
})
