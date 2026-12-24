// What the Music and Sounds pages' grids share: time from left to right under a ruler, notes from
// bottom to top beside a margin that names them. Their sizes, font and colors, the scroll wheel and
// the pinch, and the scrolling of a drag near an edge.

/** The ruler's height, and the width of the margin with the notes' names: as narrow as they allow (CSS pixels). */
export const RULER = 28
export const GUTTER = 36
/** The grid's text: the editor's font. */
export const FONT = "500 10px 'Hanken Grotesk', -apple-system, BlinkMacSystemFont, system-ui, sans-serif"

/**
 * Dragging this close to an edge of the grid (CSS pixels), or past it, scrolls it: slowly at
 * the edge, faster further out. Inside the edge, so that it works full screen too, where the
 * pointer cannot leave the window.
 */
const SCROLL_ZONE = 24
/** Pixels scrolled per frame, for each pixel into the zone; and at most. */
const SCROLL_RATE = 0.4
const SCROLL_MAX = 40

/** Pixels to scroll this frame, for a drag at `at` in a view from `low` to `high`. */
export function dragScroll(at: number, low: number, high: number): number {
  const speed = (into: number) => (into <= 0 ? 0 : Math.min(SCROLL_MAX, into * SCROLL_RATE))
  return speed(at - (high - SCROLL_ZONE)) - speed(low + SCROLL_ZONE - at)
}

/** The editor's colors, for a canvas. */
export function gridColors() {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
  return { stage: v('--stage-bg', '#202028'), panel: v('--panel', '#1e1e26'), line: v('--line', '#33333f'), text: v('--text', '#e8e8ee'), muted: v('--muted', '#8a8a99'), accent: v('--accent', '#41a6f6') }
}

/** Sizes a canvas for its place and the screen; false when it has none (hidden). `resized` is called if it changed. */
export function sizeCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, resized: () => void): boolean {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr)
  if (!w || !h) return false
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    resized()
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return true
}

/** What the wheel and the pinch change. */
export interface TimeView {
  /** The width of a step (CSS pixels). */
  width(): number
  /** Zooms to `width`, the step under `x` (from the canvas's left) staying there. */
  zoom(width: number, x: number): void
  scroll(e: WheelEvent): void
  /** Fingers are on the canvas: they pan it, no trackpad pinch. */
  touched(): boolean
}

/** The wheel and the trackpad: they scroll, and zoom the time with a pinch or ⌘. */
export function bindWheel(canvas: HTMLCanvasElement, view: TimeView) {
  const from = (clientX: number) => clientX - canvas.getBoundingClientRect().left
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    if (pinch && e.ctrlKey) return // Safari: already zoomed by gesturechange
    // Pinch (other browsers) or ⌘ + wheel.
    if (e.ctrlKey || e.metaKey) view.zoom(view.width() * Math.exp(-e.deltaY * 0.01), from(e.clientX))
    else view.scroll(e)
  }, { passive: false })

  // Safari (macOS) reports a trackpad pinch as GestureEvents with a cumulative `scale`,
  // not as ctrl + wheel. On a touch screen the fingers are touch pointers already: ignored here.
  type SafariGesture = Event & { scale: number; clientX: number }
  let pinch: { width: number; x: number } | null = null
  canvas.addEventListener('gesturestart', (e) => {
    if (!view.touched()) pinch = { width: view.width(), x: from((e as SafariGesture).clientX) }
  })
  canvas.addEventListener('gesturechange', (e) => {
    if (pinch && !view.touched()) view.zoom(pinch.width * (e as SafariGesture).scale, pinch.x)
  })
  canvas.addEventListener('gestureend', () => (pinch = null))
}
