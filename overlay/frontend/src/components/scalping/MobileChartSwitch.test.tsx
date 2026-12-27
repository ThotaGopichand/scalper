import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MobileChartSwitch } from './MobileChartSwitch'

describe('mobile chart switch', () => {
  it('keeps all three chart choices on Spot without showing an option chain button', () => {
    const onSelect = vi.fn()
    render(
      <MobileChartSwitch
        active="INDEX"
        onSelect={onSelect}
        chainOpen={false}
        onToggleChain={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Spot', pressed: true })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Option chain' })).toBeNull()
    for (const side of ['CE', 'PE']) {
      fireEvent.click(screen.getByRole('button', { name: side, pressed: false }))
      expect(onSelect).toHaveBeenLastCalledWith(side)
    }
  })

  it.each(['CE', 'PE'] as const)('opens the chain independently of %s selection', (active) => {
    const onSelect = vi.fn()
    const onToggleChain = vi.fn()
    const props = { active, onSelect, onToggleChain }
    const { rerender } = render(<MobileChartSwitch {...props} chainOpen={false} />)
    expect(screen.getByRole('button', { name: active, pressed: true })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Option chain', expanded: false }))
    expect(onToggleChain).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
    rerender(<MobileChartSwitch {...props} chainOpen />)
    fireEvent.click(screen.getByRole('button', { name: 'Option chain', expanded: true }))
    expect(onToggleChain).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Spot' }))
    expect(onSelect).toHaveBeenCalledWith('INDEX')
  })
})
