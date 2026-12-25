// Dragging rows of a side list to a folder of it (tree.ts). What is dragged follows the pointer, the list scrolls near
// its ends, Escape gives up. With a finger the list scrolls instead.

import { h } from './dialog'

export interface RowDrag {
  /** What follows the pointer. Called once, when the drag starts. */
  ghost: () => (Node | string)[]
  /** The pointer is over `el`, so far down the page: lights where it would go (`drop-into`), and says whether it goes anywhere. */
  aim: (el: Element | null, y: number) => boolean
  /** Let go where `aim` last said yes. */
  drop: () => void
  /** The drag is over, dropped or not. */
  end?: () => void
}

/** Follows the press `e` on a row of `list`: a drag once it moves, else still a click. */
export function dragRows(list: HTMLElement, e: PointerEvent, drag: RowDrag) {
  const at = { x: e.clientX, y: e.clientY }
  let ghost: HTMLElement | null = null
  let goes = false
  let scrolling = 0
  const aim = () => {
    goes = drag.aim(document.elementFromPoint(at.x, at.y), at.y)
    ghost!.classList.toggle('nowhere', !goes)
    ghost!.style.left = `${at.x + 12}px`
    ghost!.style.top = `${at.y + 6}px`
  }
  // Near an end of the list, it scrolls: a long one has its folders far from its last rows.
  const scroll = () => {
    const r = list.getBoundingClientRect()
    const by = at.y < r.top + 28 ? at.y - r.top - 28 : at.y > r.bottom - 28 ? at.y - r.bottom + 28 : 0
    if (by) {
      list.scrollTop += Math.max(-14, Math.min(14, by / 2))
      aim()
    }
    scrolling = requestAnimationFrame(scroll)
  }
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return
    if (!ghost && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return
    at.x = ev.clientX
    at.y = ev.clientY
    if (!ghost) {
      ghost = h('div', { className: 'row-ghost' }, ...drag.ghost())
      document.body.append(ghost)
      list.classList.add('dragging')
      list.setPointerCapture(e.pointerId)
      scrolling = requestAnimationFrame(scroll)
    }
    aim()
  }
  const end = (drop: boolean) => {
    stop.abort()
    if (!ghost) return
    cancelAnimationFrame(scrolling)
    ghost.remove()
    list.classList.remove('dragging')
    for (const r of list.querySelectorAll('.drop-into')) r.classList.remove('drop-into')
    drag.end?.()
    // The click that ends a drag opens nothing.
    const swallow = (ev: Event) => ev.stopPropagation()
    window.addEventListener('click', swallow, true)
    setTimeout(() => window.removeEventListener('click', swallow, true), 0)
    if (drop && goes) drag.drop()
  }
  const stop = new AbortController()
  const { signal } = stop
  window.addEventListener('pointermove', move, { signal })
  window.addEventListener('pointerup', (ev) => ev.pointerId === e.pointerId && end(true), { signal })
  window.addEventListener('pointercancel', () => end(false), { signal })
  window.addEventListener('keydown', (ev) => {
    if (!ghost || ev.key !== 'Escape') return
    ev.preventDefault()
    ev.stopPropagation()
    end(false)
  }, { signal, capture: true })
}
