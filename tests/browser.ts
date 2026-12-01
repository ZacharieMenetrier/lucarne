// The browser APIs the runtime touches, enough for node: the tests and the benchmarks.

const g = globalThis as Record<string, unknown>
g.window ??= { addEventListener() {}, removeEventListener() {}, devicePixelRatio: 1 }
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
    restore() {},
    translate: (...a: number[]) => record('translate', ...a),
    transform: (...a: number[]) => record('transform', ...a),
    scale() {},
  }
}

export function fakeCanvas(width: number, height: number, calls?: unknown[][]) {
  const ctx = fakeContext(calls)
  const canvas = { width, height, getContext: () => ctx } as unknown as HTMLCanvasElement
  return { canvas, ctx }
}

// Fonts tint their sheet on small canvases of their own: those draw nothing here.
g.OffscreenCanvas = class {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return fakeContext()
  }
}
