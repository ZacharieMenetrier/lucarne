// Resizable side bars: every page's list on the left and panel on the right are dragged wider or
// narrower by their inner edge, so tilesets, maps, songs or files show larger when needed. The
// browser remembers the widths (kept.ts), one for each side, the same on every page.
//
// The grip is an unseen strip over that edge, where the pointer turns to a resize cursor.

import { h } from './dialog'
import { keepJson, readKeptJson } from './kept'

/** The remembered widths, by side (CSS pixels). */
const WIDTH_KEY = 'lucarne.bar-widths'
/** The least a bar can be dragged to (CSS pixels): its rows stay readable, its pictures two abreast. */
const MIN_WIDTH = 160
/** The most a bar takes of the window: with one on each side, the work keeps room between them. */
const MAX_WIDTH = '35vw'

export type BarSide = 'left' | 'right'

/** The CSS variable a side's width goes in, read by every page's grid (set on the root). */
const VAR = { left: '--bar-w', right: '--side-w' } as const

function readWidths(): Partial<Record<BarSide, number>> {
  const kept = readKeptJson(WIDTH_KEY)
  return kept && typeof kept === 'object' ? kept : {}
}

/** Kept in bounds by CSS, not here: a width dragged in a large window fits a smaller one too. */
function setWidth(side: BarSide, width: number) {
  document.documentElement.style.setProperty(VAR[side], `clamp(${MIN_WIDTH}px, ${Math.round(width)}px, ${MAX_WIDTH})`)
}

/**
 * Makes `bar`, docked on `side`, resizable by its inner edge. Its width becomes a CSS variable
 * every page's grid reads, so the work gives way; until it is dragged once, the page's own width
 * in CSS stays.
 */
export function makeResizable(bar: HTMLElement, side: BarSide): void {
  const kept = readWidths()[side]
  if (typeof kept === 'number') setWidth(side, kept)
  bar.classList.add('resizable', `resizable-${side}`)
  const grip = h('div', {
    className: 'bar-grip',
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': side === 'left' ? 'Drag to resize the list' : 'Drag to resize the panel',
    title: 'Drag to resize',
  })
  bar.append(grip)
  const width = () => bar.getBoundingClientRect().width
  let drag: { x: number; width: number; moved: boolean } | null = null
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    grip.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, width: width(), moved: false }
  })
  grip.addEventListener('pointermove', (e) => {
    if (!drag) return
    const d = e.clientX - drag.x
    if (!drag.moved && Math.abs(d) < 2) return
    drag.moved = true
    document.body.classList.add('bar-dragging')
    setWidth(side, drag.width + (side === 'left' ? d : -d))
  })
  // However the drag ends: let go of, or taken away by the system.
  grip.addEventListener('lostpointercapture', () => {
    if (drag?.moved) keepJson(WIDTH_KEY, { ...readWidths(), [side]: Math.round(width()) })
    drag = null
    document.body.classList.remove('bar-dragging')
  })
}
