import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useConfirmedRules } from './useConfirmedRules'

vi.mock('./useOrderEventRefresh', () => ({ useOrderEventRefresh: vi.fn() }))
vi.mock('@/utils/toast', () => ({ showToast: { warning: vi.fn(), error: vi.fn() } }))

describe('confirmed chart rules', () => {
  it('retains the saved stop when a drag fails and displays a warning', async () => {
    const read = vi.fn(async () => ({ leg: 85 }))
    const { result } = renderHook(() => useConfirmedRules('live', read, 'Stop'))
    await waitFor(() => expect(result.current.records.leg).toBe(85))
    await act(async () => {
      expect(
        await result.current.write('leg', async () => {
          throw Error('offline')
        })
      ).toBe(false)
    })
    expect(result.current.records.leg).toBe(85)
    expect(result.current.warning).toMatch(/save unconfirmed/)
    expect(result.current.pending).toEqual({})
  })
  it('does not announce cancellation when no rule was deleted', async () => {
    const read = vi.fn(async () => ({ leg: 85 }))
    const { result } = renderHook(() => useConfirmedRules('live', read, 'Auto-entry'))
    await waitFor(() => expect(result.current.records.leg).toBe(85))
    await act(async () => {
      expect(
        await result.current.write('leg', async () => ({ status: 'success', deleted: false }), true)
      ).toBe(false)
    })
    expect(result.current.records.leg).toBe(85)
    expect(result.current.warning).toMatch(/cancellation unconfirmed/)
  })
  it('blocks overlapping edits until confirmation and reloads the saved value', async () => {
    let resolve!: (v: { status: string }) => void
    const request = new Promise<{ status: string }>((done) => {
      resolve = done
    })
    const read = vi.fn(async () => ({ leg: 85 }))
    const { result } = renderHook(() => useConfirmedRules('live', read, 'Stop'))
    await waitFor(() => expect(result.current.records.leg).toBe(85))
    let work!: Promise<boolean>
    act(() => {
      work = result.current.write('leg', () => request)
    })
    expect(result.current.pending.leg).toBe('Saving')
    const edit = vi.fn()
    expect(await result.current.write('leg', edit)).toBe(false)
    expect(edit).not.toHaveBeenCalled()
    expect(result.current.records.leg).toBe(85)
    read.mockResolvedValueOnce({ leg: 90 })
    await act(async () => {
      resolve({ status: 'success' })
      expect(await work).toBe(true)
    })
    expect(result.current.records.leg).toBe(90)
  })
  it('ignores a late response from the previous mode', async () => {
    let resolve!: (v: { status: string }) => void
    const request = new Promise<{ status: string }>((done) => {
      resolve = done
    })
    const read = vi.fn(async () => ({ leg: 85 }))
    const { result, rerender } = renderHook((mode) => useConfirmedRules(mode, read, 'Stop'), {
      initialProps: 'live',
    })
    await waitFor(() => expect(result.current.records.leg).toBe(85))
    let work!: Promise<boolean>
    act(() => {
      work = result.current.write('leg', () => request)
    })
    read.mockResolvedValueOnce({ leg: 91 })
    rerender('analyzer')
    await waitFor(() => expect(result.current.records.leg).toBe(91))
    await act(async () => {
      resolve({ status: 'success' })
      expect(await work).toBe(false)
    })
    expect(result.current.records.leg).toBe(91)
    expect(result.current.pending).toEqual({})
  })
})
