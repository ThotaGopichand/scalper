import { GripVertical } from 'lucide-react'
import { useRef, type PointerEvent } from 'react'

export type Pane = 'PE' | 'INDEX' | 'CE'
const defaults: Record<string, Pane[]> = {
  All: ['PE', 'INDEX', 'CE'],
  Index: ['INDEX'],
  Call: ['INDEX', 'CE'],
  Put: ['PE', 'INDEX'],
  'Stack CE': ['INDEX', 'CE'],
  'Stack PE': ['INDEX', 'PE'],
}
export function paneOrder(layout: string, saved: unknown): Pane[] {
  const standard = Object.hasOwn(defaults, layout) ? defaults[layout] : defaults.All
  return Array.isArray(saved) &&
    saved.length === standard.length &&
    standard.every((p) => saved.includes(p))
    ? saved
    : standard
}
export function swapPanes(order: Pane[], from: Pane, to: Pane) {
  if (!order.includes(from) || !order.includes(to)) return order
  return order.map((p) => (p === from ? to : p === to ? from : p))
}

export function PaneGrip({
  pane,
  order,
  swap,
}: {
  pane: Pane
  order: Pane[]
  swap: (a: Pane, b: Pane) => void
}) {
  const pointer = useRef<number | null>(null)
  if (order.length < 2) return null
  function hover(e: PointerEvent<HTMLButtonElement>) {
    const grid = e.currentTarget.closest('.dx-panes')
    if (!grid || pointer.current !== e.pointerId) return
    const target = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-pane]')
    const dest = target?.dataset.pane as Pane
    const valid = target && target.parentElement === grid && dest !== pane && order.includes(dest)
    const previous = grid.querySelector('[data-drop]')
    if (previous !== target) previous?.removeAttribute('data-drop')
    if (valid) {
      target.dataset.drop = ''
      return dest
    }
  }
  function clear(button: HTMLButtonElement) {
    const grid = button.closest('.dx-panes')
    grid?.removeAttribute('data-moving')
    grid?.querySelector('[data-drop]')?.removeAttribute('data-drop')
    pointer.current = null
  }
  return (
    <button
      type="button"
      className="pane-grip"
      aria-label={'Move ' + pane + ' chart'}
      title="Drag onto another chart to swap, or use arrow keys"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        pointer.current = e.pointerId
        e.currentTarget.closest('.dx-panes')?.setAttribute('data-moving', pane)
      }}
      onPointerMove={hover}
      onPointerUp={(e) => {
        if (pointer.current !== e.pointerId) return
        const dest = hover(e)
        clear(e.currentTarget)
        if (dest) swap(pane, dest)
      }}
      onLostPointerCapture={(e) => clear(e.currentTarget)}
      onPointerCancel={(e) => clear(e.currentTarget)}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
        e.stopPropagation()
        e.preventDefault()
        const dest =
          order[order.indexOf(pane) + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1)]
        if (dest && !e.repeat) swap(pane, dest)
      }}
    >
      <GripVertical size={15} />
    </button>
  )
}
