// The Tiles panel of the World page: one tileset at a time, at the panel's width, to pick from: a
// block of its tiles, one of its animations, or an autotile, taken whole. What is picked is the
// pencil's (`World.brush`).

import { fullPiece } from '../../../runtime/autotiles'
import { h } from '../dialog'
import { icon } from '../icons'
import type { Placed } from '../pixels/editor'
import { isTileset, tilesetKey, tilesetName } from '../sprite'
import { markLayer } from '../viewport'
import type { World } from './world'

export class TilePicker {
  readonly root: HTMLElement
  /** The tileset shown, and its animations. */
  private readonly list = h('div', { className: 'world-pickers' })
  /** Chooses the tileset shown: a quiet chip in the panel's head. */
  private readonly select: HTMLSelectElement
  private readonly switch: HTMLLabelElement
  private readonly label = h('span', { className: 'chip-select-label' })
  /** The tileset shown (one at a time, so that it gets the panel's whole width). */
  private shown: string | null = null

  constructor(
    private readonly world: World,
    /** The sprites of the board, the tilesets among them. */
    private readonly sprites: ReadonlyMap<string, Placed>,
    /** A tileset's picture, as the maps draw it now. */
    private readonly sheet: (tileset: string) => HTMLCanvasElement | null,
  ) {
    this.select = h('select', {
      className: 'world-tileset-select',
      'aria-label': 'Tileset shown',
      onchange: () => {
        this.shown = this.select.value
        this.render()
      },
    })
    // The native select lies invisible over the chip, so a click still opens the system list
    // (and keeps its 16px font, which stops iOS from zooming).
    this.switch = h('label', { className: 'chip-select' }, this.label, h('span', { className: 'chip-select-icon', html: icon('expand') }), this.select)
    this.root = h('section', { className: 'world-tilesets' },
      h('div', { className: 'panel-head' }, h('h2', {}, 'Tileset'), this.switch),
      this.list)
    new ResizeObserver(() => this.fit()).observe(this.list)
  }

  private metaOf(tileset: string) {
    return this.sprites.get(tilesetKey(tileset))?.sprite.meta
  }

  /** The picture of the tileset shown, at the panel's width, to pick tiles from, and the list
   * to switch to another one. */
  render() {
    this.list.replaceChildren()
    const names = [...this.sprites.keys()].filter(isTileset).map(tilesetName).sort()
    this.select.replaceChildren(...names.map((n) => h('option', { value: n }, n)))
    // The one shown stays shown; otherwise the brush's, otherwise the first.
    const brush = this.world.brush?.tileset
    const name = this.shown && names.includes(this.shown) ? this.shown : brush && names.includes(brush) ? brush : (names[0] ?? null)
    this.shown = name
    this.switch.hidden = !name
    if (!name) {
      this.list.append(h('p', { className: 'muted' }, 'No tilesets yet. Make one on the Pixels page, with New.'))
      return
    }
    this.select.value = name
    this.label.textContent = name
    const sheet = this.sheet(name)
    if (!sheet) return
    const t = this.world.tileSize
    // An autotile is taken whole: the map picks its pieces. A Lines piece may also be placed by
    // hand, from the grid under it (it then never changes); a Dual grid piece never is, being
    // half a tile off the cells.
    const format = this.world.tilesetFormat(name)
    if (format) {
      const full = fullPiece(format)
      const view = h('canvas', { width: 32, height: 32, className: 'world-anim-view' })
      const c = view.getContext('2d')!
      c.imageSmoothingEnabled = false
      c.drawImage(sheet, full.column * t, full.row * t, t, t, 0, 0, 32, 32)
      const b = this.world.brush
      this.list.append(h('div', { className: 'world-anims' }, h('button', {
        type: 'button',
        className: `world-anim${b?.auto && b.tileset === name ? ' active' : ''}`,
        title: format === 'dual' ? `Paint ${name}: the cells painted are ${name}, its edges drawn by themselves` : `Paint ${name}: each cell joins its neighbours`,
        onclick: () => this.world.setBrush({ tileset: name, col: 0, row: 0, w: 1, h: 1, turn: 0, auto: true }),
      }, view, h('span', {}, `${name} (${format === 'dual' ? 'dual grid' : 'lines'})`))))
      if (format === 'dual') return
    }
    const canvas = h('canvas', { className: 'world-picker', 'data-tileset': name })
    let start: { col: number; row: number } | null = null
    const cellOf = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      const cols = Math.floor(sheet.width / t)
      const rows = Math.floor(sheet.height / t)
      return {
        col: Math.max(0, Math.min(cols - 1, Math.floor(((e.clientX - r.left) / r.width) * cols))),
        row: Math.max(0, Math.min(rows - 1, Math.floor(((e.clientY - r.top) / r.height) * rows))),
      }
    }
    const pick = (a: { col: number; row: number }, b: { col: number; row: number }) =>
      this.world.setBrush({ tileset: name, col: Math.min(a.col, b.col), row: Math.min(a.row, b.row), w: Math.abs(a.col - b.col) + 1, h: Math.abs(a.row - b.row) + 1, turn: 0 })
    canvas.addEventListener('pointerdown', (e) => {
      start = cellOf(e)
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        // Pointer already released: not important.
      }
      pick(start, start)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (start) pick(start, cellOf(e))
    })
    const end = () => (start = null)
    canvas.addEventListener('pointerup', end)
    canvas.addEventListener('pointercancel', end)
    this.list.append(canvas)
    this.renderAnimations(name)
    this.fit()
  }

  /** Follows what the pencil holds: tiles picked from another place (the eyedropper on the map) show their tileset. */
  update() {
    const want = this.world.brush?.tileset
    if (want && want !== this.shown && this.sheet(want)) {
      this.shown = want
      this.render()
    } else this.drawSheets()
  }

  /** The palette's animations playing (see `renderAnimations`), stopped when they are drawn anew. */
  private animationTimer = 0

  /**
   * A tileset's animations, under its tiles in the palette: each playing, with its name. A
   * click takes it, and the pencil puts it down, one cell; its tiles stay in the grid above,
   * to place one by one.
   */
  private renderAnimations(tileset: string) {
    clearInterval(this.animationTimer)
    const list = this.metaOf(tileset)?.animations?.filter((a) => a.frames.length) ?? []
    if (!list.length) return
    const sheet = this.sheet(tileset)
    if (!sheet) return
    const t = this.world.tileSize
    const size = 32
    const swatches = list.map((a) => {
      const canvas = h('canvas', { width: size, height: size, className: 'world-anim-view' })
      const button = h('button', {
        type: 'button',
        className: 'world-anim',
        title: `${a.name}: ${a.frames.length} frames at ${a.fps} per second`,
        onclick: () => this.world.setBrush({ tileset, col: 0, row: 0, w: 1, h: 1, turn: 0, anim: a.name }),
      }, canvas, h('span', {}, a.name))
      return { a, canvas, button }
    })
    let last = ''
    const draw = () => {
      if (!this.list.isConnected) return
      const b = this.world.brush
      const now = performance.now()
      const key = swatches.map(({ a }) => Math.floor((now * a.fps) / 1000) % a.frames.length).join() + (b?.anim ?? '')
      if (key === last) return
      last = key
      for (const { a, canvas, button } of swatches) {
        const f = a.frames[Math.floor((now * a.fps) / 1000) % a.frames.length]
        const ctx = canvas.getContext('2d')!
        ctx.imageSmoothingEnabled = false
        ctx.clearRect(0, 0, size, size)
        ctx.drawImage(sheet, f.column * t, f.row * t, t, t, 0, 0, size, size)
        button.classList.toggle('active', b?.tileset === tileset && b.anim === a.name)
      }
    }
    draw()
    this.animationTimer = window.setInterval(draw, 1000 / 30)
    this.list.append(h('div', { className: 'world-anims', role: 'list', 'aria-label': 'Animations' }, ...swatches.map((s) => s.button)))
  }

  /** Sizes the tileset pictures to the panel's whole width, then redraws them. The canvas
   *  is backed by exactly one pixel per screen pixel and drawn without smoothing, so the
   *  pixels stay crisp at any scale: some are one screen pixel wider than others, which
   *  only shows at very small scales, where a whole-number scale would leave a wide gap. */
  fit() {
    const dpr = window.devicePixelRatio || 1
    const width = Math.floor(this.list.clientWidth * dpr)
    if (!width) return // Page or tab hidden: fitted when it shows (the panel is observed).
    for (const canvas of this.list.querySelectorAll<HTMLCanvasElement>('canvas.world-picker')) {
      const sheet = this.sheet(canvas.dataset.tileset!)
      if (!sheet) continue
      canvas.width = width
      canvas.height = Math.round((sheet.height * width) / sheet.width)
      canvas.style.width = `${canvas.width / dpr}px`
      canvas.style.height = `${canvas.height / dpr}px`
    }
    this.drawSheets()
  }

  /** Redraws the tileset pictures, with their grid and the tiles picked. */
  private drawSheets() {
    const t = this.world.tileSize
    const b = this.world.brush
    for (const canvas of this.list.querySelectorAll<HTMLCanvasElement>('canvas.world-picker')) {
      const name = canvas.dataset.tileset!
      const sheet = this.sheet(name)
      if (!sheet) continue
      const ctx = canvas.getContext('2d')!
      const k = canvas.width / sheet.width
      const px = (v: number) => Math.round(v * k)
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(sheet, 0, 0, canvas.width, canvas.height)
      const lw = Math.max(1, Math.round(window.devicePixelRatio || 1))
      ctx.fillStyle = 'rgba(255, 255, 255, 0.15)'
      for (let x = t; x < sheet.width; x += t) ctx.fillRect(px(x), 0, lw, canvas.height)
      for (let y = t; y < sheet.height; y += t) ctx.fillRect(0, px(y), canvas.width, lw)
      // The tiles on a layer of their own are marked with its place from the bottom: painted,
      // they go on it, over or under the other layers' tiles of the cell.
      for (const c of this.metaOf(name)?.layers ?? []) {
        const layer = this.world.layers.indexOf(c.layer)
        if (layer < 0 || layer === this.world.defaultLayer) continue
        markLayer(ctx, px(c.column * t), px(c.row * t), px((c.column + 1) * t) - px(c.column * t), lw, layer + 1, false)
      }
      if (b && b.tileset === name && b.anim === undefined && !b.auto) {
        for (const [color, inset] of [['#000', 0], ['#fff', lw]] as const) {
          ctx.strokeStyle = color
          ctx.lineWidth = lw
          const x0 = px(b.col * t), y0 = px(b.row * t)
          const x1 = px((b.col + b.w) * t), y1 = px((b.row + b.h) * t)
          ctx.strokeRect(x0 + lw / 2 + inset, y0 + lw / 2 + inset, x1 - x0 - lw - 2 * inset, y1 - y0 - lw - 2 * inset)
        }
      }
    }
  }
}
