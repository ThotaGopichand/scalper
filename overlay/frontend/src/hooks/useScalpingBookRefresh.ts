import { useCallback, useEffect, useRef } from 'react'

// Broker acknowledgement can precede both the fill and the position snapshot.
// Refresh reads only. Never retry an order.
export function useScalpingBookRefresh(refresh: () => void, drawerOpen: boolean, mode: string) {
  const timers = useRef<number[]>([])
  const clear = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id))
    timers.current = []
  }, [])
  useEffect(() => clear, [mode, clear])
  useEffect(() => {
    if (!drawerOpen) return
    refresh()
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, 10000)
    return () => window.clearInterval(id)
  }, [drawerOpen, mode, refresh])
  return useCallback(() => {
    clear()
    refresh()
    timers.current = [900, 3000, 7500].map((ms) => window.setTimeout(refresh, ms))
  }, [clear, refresh])
}
