import { type PointerEvent, useCallback, useEffect, useRef } from 'react'
import type { OptionType } from '@/types/scalping'

interface MobileStrikeButtonProps {
  side: OptionType
  strike?: number
  onFlip: () => void
  onOpenChain: () => void
}

const HOLD_MS = 500
const MOVE_TOLERANCE = 10

/** Keep the pointer captured until release so a hold cannot select a premium under it. */
export function MobileStrikeButton({ side, strike, onFlip, onOpenChain }: MobileStrikeButtonProps) {
  const press = useRef<{ id: number; x: number; y: number; timer: number } | null>(null)
  const skipClick = useRef(false)

  const finish = useCallback((cancel = false) => {
    if (!press.current) return
    window.clearTimeout(press.current.timer)
    press.current = null
    if (cancel) skipClick.current = true
  }, [])

  useEffect(() => {
    const cancel = () => finish(true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      cancel()
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [finish])

  function start(event: PointerEvent<HTMLButtonElement>) {
    finish(true)
    if (!event.isPrimary || event.button !== 0) return
    const { pointerId, clientX, clientY } = event
    event.currentTarget.setPointerCapture(pointerId)
    skipClick.current = false
    press.current = {
      id: pointerId,
      x: clientX,
      y: clientY,
      timer: window.setTimeout(() => {
        skipClick.current = true
        onOpenChain()
      }, HOLD_MS),
    }
  }

  return (
    <button
      type="button"
      title="Tap to flip CE / PE. Hold for option chain"
      aria-label={`${strike ?? 'Strike'} ${side}, switch to ${side === 'CE' ? 'PE' : 'CE'}`}
      onPointerDown={start}
      onPointerMove={(event) => {
        const p = press.current
        if (
          p &&
          p.id === event.pointerId &&
          Math.hypot(event.clientX - p.x, event.clientY - p.y) > MOVE_TOLERANCE
        )
          finish(true)
      }}
      onPointerUp={() => finish()}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        // Keyboard and assistive activations have no preceding pointer sequence.
        if (!skipClick.current || event.detail === 0) onFlip()
      }}
      className={`h-7 touch-none select-none whitespace-nowrap rounded bg-transparent px-1 font-mono text-[11px] font-bold active:bg-white/10 [-webkit-touch-callout:none] ${side === 'CE' ? 'text-[#4EDEA3]' : 'text-[#93C5FD]'}`}
    >
      {strike ?? '—'}
      <span className="mc-strike-side">&nbsp;{side}</span>
    </button>
  )
}
