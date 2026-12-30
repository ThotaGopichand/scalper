import { renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useScalpingBookRefresh } from './useScalpingBookRefresh'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('refreshes after acknowledgement and delayed fills, coalescing consecutive orders', () => {
  const read = vi.fn()
  const hook = renderHook(({ mode }) => useScalpingBookRefresh(read, false, mode), {
    initialProps: { mode: 'live' },
  })
  act(() => {
    hook.result.current()
    hook.result.current()
    vi.advanceTimersByTime(3100)
  })
  expect(read).toHaveBeenCalledTimes(4)
  hook.rerender({ mode: 'analyzer' })
  vi.advanceTimersByTime(10000)
  expect(read).toHaveBeenCalledTimes(4)
  hook.unmount()
})

it('refreshes on drawer open and cancels polling on close', () => {
  const read = vi.fn()
  const hook = renderHook(({ open }) => useScalpingBookRefresh(read, open, 'analyzer'), {
    initialProps: { open: false },
  })
  hook.rerender({ open: true })
  vi.advanceTimersByTime(10000)
  expect(read).toHaveBeenCalledTimes(2)
  hook.rerender({ open: false })
  vi.advanceTimersByTime(20000)
  expect(read).toHaveBeenCalledTimes(2)
  hook.unmount()
})
