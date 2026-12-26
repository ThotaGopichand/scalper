import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SCALP_THEMES } from '@/lib/scalpingThemes'
import { LayoutPicker, OneClickSetting, ThemeGallery } from './MobileSettings'

describe('mobile chart settings', () => {
  it('keeps the selected layout when its preview is tapped again', () => {
    const onToggle = vi.fn()
    render(<LayoutPicker split theme="vega" onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'Split charts', pressed: true }))
    expect(onToggle).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Single chart', pressed: false }))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('maps each candle preview to the matching palette', () => {
    const onChange = vi.fn()
    render(<ThemeGallery value="ice" onChange={onChange} />)
    for (const theme of SCALP_THEMES) {
      const preview = screen.getByRole('button', { name: theme.name, pressed: theme.id === 'ice' })
      fireEvent.click(preview)
      expect(onChange).toHaveBeenLastCalledWith(theme.id)
    }
  })

  it('changes one-click trading only through the switch', () => {
    const onChange = vi.fn()
    render(<OneClickSetting armed={false} onChange={onChange} />)
    fireEvent.click(screen.getByText(/Buy buttons send orders/))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('switch', { name: 'One-click trading', checked: false }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true)
  })
})
