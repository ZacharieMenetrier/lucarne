// Resizable lateral bars: every page's list on the left and panel on the right can be dragged
// wider or narrower, so tilesets, maps, songs or files show larger when needed. The widths are
// remembered by this browser (kept.ts), and each bar has a minimum so its rows stay readable.
//
// A drag is started by the bar's own grip (a thin strip on its inner edge, with a double arrow)
// or by its border itself, 4px into the bar. While dragging, the page's text is not selected.

import { h } from './dialog'
import { icon } from './icons'
import { keep, readKept } from './kept'

/** The remembered widths, by the bar's role on the page (kept as CSS lengths). */
const WIDTH_KEY = 'lucarne.bar-widths'
/** The least a bar can be dragged to (CSS pixels), so its rows stay readable. */
const MIN_WIDTH = 140
/** How far into a bar's inner edge a press still starts a drag (CSS pixels). */
const GRAB = 5

export type BarSide = 'left' | 'right'

interface Widths {
  left?: string
  right?: string
}

function readWidths(): Widths {
  const raw = readKept(WIDTH_KEY)
  try {
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? (parsed as Widths) : {}
  } catch {
    return {}
  }
}

function writeWidths(widths: Widths) {
  keep(WIDTH_KEY, JSON.stringify(widths))
}

/** The CSS length a remembered width is, null for none or an unusable one. */
function cssWidth(value: string | undefined): string | null {
  return value && /^[1-9]\d*(\.\d+)?(px|%)$/.test(value) ? value : null
}

/** The CSS variable a side's width goes in, read by every page's grid (set on the root). */
const VAR = { left: '--bar-w', right: '--side-w' } as const

/**
 * Makes `bar` resizable along `side`: a grip is added on its inner edge, and the bar's width
 * becomes a CSS variable (on the root, where every page's grid reads it), so the stage gives
 * way. The width last dragged is remembered and applied now. The page's own width in CSS
 * (var(--list), 260px, var(--side)) stays as the fallback.
 */
export function makeResizable(bar: HTMLElement, side: BarSide): void {
  const widths = readWidths()
  const kept = cssWidth(side === 'left' ? widths.left : widths.right)
  if (kept) document.documentElement.style.setProperty(VAR[side], kept)
  bar.classList.add('resizable', `resizable-${side}`)
  const grip = h('div', {
    className: 'bar-grip',
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': side === 'left' ? 'Drag to resize the list' : 'Drag to resize the panel',
    title: 'Drag to resize',
    html: icon('grip'),
  })
  bar.append(grip)
  let startX = 0
  let startW = 0
  let moved = false
  const onMove = (e: PointerEvent) => {
    if (moved === false && Math.abs(e.clientX - startX) < 2) return
    moved = true
    document.body.classList.add('bar-dragging')
    const sign = side === 'left' ? 1 : -1
    const w = Math.max(MIN_WIDTH, startW + sign * (e.clientX - startX))
    document.documentElement.style.setProperty(VAR[side], `${Math.round(w)}px`)
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    if (!moved) return
    document.body.classList.remove('bar-dragging')
    const value = document.documentElement.style.getPropertyValue(VAR[side])
    const next = { ...readWidths() }
    if (side === 'left') next.left = value || undefined
    else next.right = value || undefined
    writeWidths(next)
  }
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const fromGrip = e.target === grip || grip.contains(e.target as Node)
    if (!fromGrip) {
      // The bar's own inner edge (its border), a few pixels into it.
      const r = bar.getBoundingClientRect()
      const atEdge = side === 'left' ? e.clientX - r.left <= GRAB : r.right - e.clientX <= GRAB
      if (!atEdge) return
    }
    e.preventDefault()
    moved = false
    startX = e.clientX
    startW = bar.getBoundingClientRect().width
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }
  bar.addEventListener('pointerdown', onDown)
}
