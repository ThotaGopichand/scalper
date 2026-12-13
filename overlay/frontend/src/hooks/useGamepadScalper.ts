import { useEffect, useInsertionEffect, useRef, useState } from 'react'
import type { GamepadActionId, GamepadBindings } from '@/lib/scalpingGamepad'

interface UseGamepadScalperOptions {
  bindings: GamepadBindings
  capturing: boolean
  onAction: (action: GamepadActionId, buttonIndex: number) => void
  onCaptureButton?: (buttonIndex: number) => void
}

export interface GamepadStatus {
  connected: boolean
  controllerName: string
  lastButtonIndex: number | null
}

const ANALOG_PRESS_THRESHOLD = 0.55

function isButtonPressed(btn: GamepadButton | undefined): boolean {
  if (!btn) return false
  return Boolean(btn.pressed || btn.value >= ANALOG_PRESS_THRESHOLD)
}

/**
 * Edge-triggered browser Gamepad API poller.
 *
 * Only runs a requestAnimationFrame loop while at least one gamepad is
 * connected, ignores unfocused/hidden tabs so background windows never fire
 * orders, and routes presses to `onCaptureButton` while binding capture is open.
 */
export function useGamepadScalper({
  bindings,
  capturing,
  onAction,
  onCaptureButton,
}: UseGamepadScalperOptions): GamepadStatus {
  const [connected, setConnected] = useState(false)
  const [controllerName, setControllerName] = useState('')
  const [lastButtonIndex, setLastButtonIndex] = useState<number | null>(null)

  const latestRef = useRef({ bindings, capturing, onAction, onCaptureButton })
  useInsertionEffect(() => {
    latestRef.current = { bindings, capturing, onAction, onCaptureButton }
  })

  const prevPressedRef = useRef<Map<number, boolean[]>>(new Map())

  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return
    }

    let rafId: number | null = null
    let disposed = false

    const syncConnected = () => {
      const pads = Array.from(navigator.getGamepads()).filter((g): g is Gamepad =>
        Boolean(g?.connected)
      )
      setConnected(pads.length > 0)
      setControllerName(pads[0]?.id ?? '')
      return pads
    }

    const tick = () => {
      if (disposed) return
      const pads = navigator.getGamepads()
      let anyConnected = false
      const canProcessInput =
        typeof document !== 'undefined' && !document.hidden && document.hasFocus()

      for (const pad of pads) {
        if (!pad || !pad.connected) continue
        anyConnected = true
        const prev = prevPressedRef.current.get(pad.index) ?? []
        const next: boolean[] = []

        for (let i = 0; i < pad.buttons.length; i++) {
          const pressed = isButtonPressed(pad.buttons[i])
          next[i] = pressed
          if (pressed && !prev[i] && canProcessInput) {
            setLastButtonIndex(i)
            const cur = latestRef.current
            if (cur.capturing) {
              cur.onCaptureButton?.(i)
            } else {
              const action = cur.bindings[i]
              if (action) cur.onAction(action, i)
            }
          }
        }
        prevPressedRef.current.set(pad.index, next)
      }

      if (anyConnected) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        rafId = null
        setConnected(false)
        setControllerName('')
      }
    }

    const ensureLoop = () => {
      const pads = syncConnected()
      if (pads.length > 0 && rafId == null && !disposed) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    const onConnect = () => ensureLoop()
    const onDisconnect = () => {
      const pads = syncConnected()
      for (const idx of prevPressedRef.current.keys()) {
        if (!pads.some((p) => p.index === idx)) {
          prevPressedRef.current.delete(idx)
        }
      }
    }

    ensureLoop()
    window.addEventListener('gamepadconnected', onConnect)
    window.addEventListener('gamepaddisconnected', onDisconnect)
    return () => {
      disposed = true
      if (rafId != null) window.cancelAnimationFrame(rafId)
      window.removeEventListener('gamepadconnected', onConnect)
      window.removeEventListener('gamepaddisconnected', onDisconnect)
    }
  }, [])

  return { connected, controllerName, lastButtonIndex }
}
