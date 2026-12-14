// The browser APIs the runtime touches, enough for node: the tests and the benchmarks.

const g = globalThis as Record<string, unknown>
g.window ??= { addEventListener() {}, removeEventListener() {}, focus() {}, devicePixelRatio: 1 }
g.navigator ??= {}
g.requestAnimationFrame = () => 0
g.cancelAnimationFrame = () => {}

/** A 2D context that records fills and images, in display pixels (or nothing, without a list). */
export function fakeContext(calls?: unknown[][]) {
  const record = calls ? (...a: unknown[]) => void calls.push(a) : () => {}
  return {
    imageSmoothingEnabled: true,
    fillStyle: '',
    globalCompositeOperation: '',
    fillRect: (...a: number[]) => record('rect', ...a),
    clearRect() {},
    drawImage: (...a: unknown[]) => record('image', ...a.slice(1)),
    save() {},
    beginPath() {},
    rect() {},
    clip() {},
    restore() {},
    translate: (...a: number[]) => record('translate', ...a),
    transform: (...a: number[]) => record('transform', ...a),
    scale() {},
  }
}

/**
 * A canvas that records what is drawn on it, and the events listened to on it: `send` fires
 * one (a pointer's, at display pixels: the canvas is shown at its own size, from (0, 0)).
 */
export function fakeCanvas(width: number, height: number, calls?: unknown[][]) {
  const ctx = fakeContext(calls)
  const listeners = new Map<string, (e: unknown) => void>()
  const canvas = {
    width,
    height,
    getContext: () => ctx,
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height }),
  }
  const send = (type: string, e: Record<string, unknown>) => listeners.get(type)?.({ preventDefault() {}, button: 0, pointerId: 1, pointerType: 'touch', ...e })
  return { canvas: canvas as unknown as HTMLCanvasElement, ctx, send }
}

// Fonts tint their sheet on small canvases of their own: those draw nothing here. No WebGL2.
g.OffscreenCanvas = class {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext(kind: string) {
    return kind === '2d' ? fakeContext() : null
  }
}

// No WebGL2 here: the runner paints its (fake) canvas with the 2D painter, which hands the
// fake context what it draws; a canvas without a 2D context paints nothing. Imported once the
// globals above are set.
const { setPainterOf } = await import('../runtime/frame')
const { canvasPainter } = await import('../runtime/canvas')
setPainterOf((canvas) => (canvas.getContext('2d') ? canvasPainter(canvas) : null))
