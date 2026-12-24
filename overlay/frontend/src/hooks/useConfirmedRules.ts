import { useCallback, useEffect, useRef, useState } from 'react'
import { showToast } from '@/utils/toast'
import { useOrderEventRefresh } from './useOrderEventRefresh'

type Reply = { status: string; deleted?: boolean; message?: string }

// Charts always use the last server snapshot. No optimistic "saved" or
// "cancelled" states. Reject overlapping edits to the same rule.
export function useConfirmedRules<T>(
  mode: unknown,
  read: () => Promise<Record<string, T>>,
  label: string
) {
  const [records, setRecords] = useState<Record<string, T>>({})
  const [pending, setPending] = useState<Record<string, string>>({})
  const [warning, setWarning] = useState('')
  const [readFailed, setReadFailed] = useState(false)
  const currentMode = useRef(mode)
  const active = useRef(new Set<string>())
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const n = ++seq.current
    try {
      const data = await read()
      if (n === seq.current) {
        setRecords(data)
        setReadFailed(false)
      }
    } catch {
      if (n === seq.current) setReadFailed(true)
    }
  }, [label, read])
  useEffect(() => {
    currentMode.current = mode
    active.current.clear()
    setPending({})
    setRecords({})
    setReadFailed(false)
    setWarning('')
    void reload()
    return () => {
      seq.current++
    }
  }, [mode, reload])
  useOrderEventRefresh(reload, {
    events: [
      'analyzer_update',
      'order_event',
      'close_position_event',
      'scalping_sl_update',
      'scalping_index_entry_update',
      'scalping_index_trigger_update',
    ],
    delay: 160,
  })
  useEffect(() => {
    window.addEventListener('online', reload)
    window.addEventListener('focus', reload)
    return () => {
      window.removeEventListener('online', reload)
      window.removeEventListener('focus', reload)
    }
  }, [reload])
  const write = useCallback(
    async (key: string, request: () => Promise<Reply>, deleting = false) => {
      if (currentMode.current !== mode || active.current.has(key)) {
        showToast.warning('Wait for the previous change to finish', 'orders')
        return false
      }
      active.current.add(key)
      setPending((prev) => ({ ...prev, [key]: deleting ? 'Cancelling' : 'Saving' }))
      try {
        const result = await request()
        if (result.status !== 'success' || (deleting && result.deleted !== true)) throw new Error()
        if (currentMode.current !== mode) return false
        setWarning('')
        await reload()
        return currentMode.current === mode
      } catch {
        if (currentMode.current !== mode) return false
        const msg =
          label +
          (deleting
            ? ' cancellation unconfirmed. Check active rules and orders.'
            : ' save unconfirmed. Verify protection.')
        setWarning(msg)
        showToast.error(msg, 'orders')
        await reload()
        return false
      } finally {
        if (currentMode.current === mode) {
          active.current.delete(key)
          setPending((prev) => {
            const next = { ...prev }
            delete next[key]
            return next
          })
        }
      }
    },
    [mode, label, reload]
  )
  return {
    records,
    pending,
    warning: readFailed ? label + ' unavailable. Check server state.' : warning,
    write,
    reload,
    setWarning,
  }
}
