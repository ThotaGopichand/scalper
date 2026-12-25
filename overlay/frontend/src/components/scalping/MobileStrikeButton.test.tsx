import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MobileStrikeButton } from './MobileStrikeButton'

function setup() {
  const onFlip = vi.fn()
  const onOpenChain = vi.fn()
  const { unmount } = render(
    <MobileStrikeButton side="CE" strike={25800} onFlip={onFlip} onOpenChain={onOpenChain} />
  )
  const button = screen.getByRole('button', { name: /25800 CE, switch to PE/ })
  button.setPointerCapture = vi.fn()
  const pointer = {
    isPrimary: true,
    pointerId: 5,
    pointerType: 'touch',
    button: 0,
    clientX: 2,
    clientY: 2,
  }
  const start = () => fireEvent.pointerDown(button, pointer)
  const end = () => {
    fireEvent.pointerUp(button, pointer)
    fireEvent.lostPointerCapture(button, pointer)
    fireEvent.click(button, { detail: 1 })
  }
  return { button, pointer, start, end, onFlip, onOpenChain, unmount }
}

describe('mobile strike gestures', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('flips the chart on taps and keyboard clicks without opening the chain', () => {
    const { button, start, end, onFlip, onOpenChain } = setup()
    start()
    vi.advanceTimersByTime(120)
    end()
    vi.advanceTimersByTime(600)
    expect(onFlip).toHaveBeenCalledTimes(1)
    fireEvent.click(button, { detail: 0 })
    expect(onFlip).toHaveBeenCalledTimes(2)
    expect(onOpenChain).not.toHaveBeenCalled()
  })

  it('opens the chain once and consumes the release click without swallowing the next tap', () => {
    const { start, end, onFlip, onOpenChain } = setup()
    start()
    vi.advanceTimersByTime(1000)
    expect(onOpenChain).toHaveBeenCalledTimes(1)
    end()
    expect(onFlip).not.toHaveBeenCalled()
    start()
    end()
    expect(onFlip).toHaveBeenCalledTimes(1)
  })

  it.each(['move', 'cancel', 'blur', 'unmount'])('cancels a held strike on %s', (action) => {
    const { button, pointer, start, end, onFlip, onOpenChain, unmount } = setup()
    start()
    if (action === 'move') fireEvent.pointerMove(button, { ...pointer, clientY: 25 })
    if (action === 'cancel') fireEvent.pointerCancel(button, pointer)
    if (action === 'blur') fireEvent.blur(window)
    if (action === 'unmount') unmount()
    vi.advanceTimersByTime(600)
    if (action !== 'unmount') end()
    expect(onOpenChain).not.toHaveBeenCalled()
    expect(onFlip).not.toHaveBeenCalled()
  })
})
