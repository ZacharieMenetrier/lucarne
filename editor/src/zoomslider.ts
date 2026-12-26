// The magnifying glass among the view controls of the Pixels and World pages: it opens a slider
// from the smallest zoom to the largest, around the middle of the view. The slider goes by
// doublings (its value is the zoom's log2), so every part of it zooms as much as any other, and
// it follows the zoom while it is open (a pinch, the wheel, the keys).

import { fillSlider, h } from './dialog'
import { icon } from './icons'
import { MAX_ZOOM, MIN_ZOOM, type Viewport } from './viewport'

/** The button and its slider, for a view that may be made after them. */
export function zoomSlider(view: () => Viewport): HTMLElement {
  const slider = h('input', { type: 'range', min: Math.log2(MIN_ZOOM), max: Math.log2(MAX_ZOOM), step: 'any', 'aria-label': 'Zoom' })
  const menu = h('div', { className: 'zoom-menu', hidden: true }, slider)
  const button = h('button', { type: 'button', className: 'icon', title: 'Zoom (+ and -)', 'aria-label': 'Zoom', 'aria-expanded': 'false', html: icon('search') })
  const root = h('div', { className: 'zoom-control' }, button, menu)

  const follow = () => {
    slider.value = String(Math.log2(view().zoomRaw))
    slider.setAttribute('aria-valuetext', `${view().zoom}×`)
    fillSlider(slider)
  }
  const show = (open: boolean) => {
    menu.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    button.classList.toggle('active', open)
    view().onRender = open ? follow : null
    if (open) follow()
  }

  button.addEventListener('click', () => show(!!menu.hidden))
  slider.addEventListener('input', () => {
    const { width, height } = view().canvas
    view().zoomAt(2 ** Number(slider.value), width / 2, height / 2)
    fillSlider(slider)
  })
  // Let go of, it gives the keyboard back to the page's shortcuts.
  slider.addEventListener('pointerup', () => slider.blur())
  // It closes on a press anywhere else (which still does what it does), and on Esc, before Esc
  // does anything else.
  document.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !root.contains(e.target as Node)) show(false)
  }, true)
  window.addEventListener('keydown', (e) => {
    if (menu.hidden || e.key !== 'Escape') return
    show(false)
    e.preventDefault()
    e.stopImmediatePropagation()
  }, true)
  return root
}
