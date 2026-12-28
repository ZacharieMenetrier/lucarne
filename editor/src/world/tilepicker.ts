// The Tiles panel of the World page: one tileset at a time, at the panel's width, to pick from: a
// block of its tiles, one of its animations, or an autotile, taken whole. What is picked is the
// pencil's (`World.brush`). The picture fills the panel; the bar under it says which tile the
// pointer is on, and holds the zoom.

import { fullPiece } from '../../../runtime/autotiles'
import { h } from '../dialog'
import { icon } from '../icons'
import type { Placed } from '../pixels/editor'
import { MAX_TILESET_COLUMNS, isTileset, tilesetKey, tilesetName } from '../sprite'
import { markLayer } from '../viewport'
import type { World } from './world'

/** The well around a short tileset: the board's dark. */
const WELL = '#161616'

/** The checker behind a tileset's transparent pixels: two greys, 8 pixels a square. */
let checkerCanvas: HTMLCanvasElement | null = null
function checker(): HTMLCanvasElement {
  if (!checkerCanvas) {
    checkerCanvas = document.createElement('canvas')
    checkerCanvas.width = checkerCanvas.height = 16
    const c = checkerCanvas.getContext('2d')!
    c.fillStyle = '#3a3a44'
    c.fillRect(0, 0, 16, 16)
    c.fillStyle = '#2e2e36'
    c.fillRect(0, 0, 8, 8)
    c.fillRect(8, 8, 8, 8)
  }
  return checkerCanvas
}

/** The most the picture zooms: 8 times the panel's fit. A button step is ×1.25; a wheel notch about ×1.5. */
const MAX_PICKER_ZOOM = 8
const ZOOM_STEP = 1.25

export class TilePicker {
  readonly root: HTMLElement
  /** The tileset shown, and its animations. */
  private readonly list = h('div', { className: 'world-pickers' })
  /** Chooses the tileset shown: a quiet chip in the panel's head. */
  private readonly select: HTMLSelectElement
  private readonly switch: HTMLLabelElement
  private readonly label = h('span', { className: 'chip-select-label' })
  /** The zoom of the picture: 1 is the whole tileset at the panel's width, no margins. */
  private zoom = 1
  /** The tile under the pointer, while it is over the picture. */
  private hover: { col: number; row: number } | null = null
  /** The bar's text about the picture: the tile under the pointer, the tiles picked, or the size. */
  private readonly where = h('span', { className: 'world-picker-where', 'aria-live': 'polite' })
  private readonly zoomOut = h('button', { type: 'button', className: 'icon', title: 'Zoom out', 'aria-label': 'Zoom out', html: icon('remove'), onclick: () => this.setZoom(this.zoom / ZOOM_STEP) })
  private readonly zoomIn = h('button', { type: 'button', className: 'icon', title: 'Zoom in', 'aria-label': 'Zoom in', html: icon('add'), onclick: () => this.setZoom(this.zoom * ZOOM_STEP) })
  /** The zoom as a figure: a click fits the whole tileset to the panel again. */
  private readonly zoomLabel = h('button', { type: 'button', className: 'world-picker-fit', title: 'Fit the whole tileset to the panel', onclick: () => this.setZoom(1) })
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
      h('div', { className: 'panel-head world-tilesets-head' }, h('h2', {}, 'Tileset'), this.switch),
      this.list)
    new ResizeObserver(() => this.fit()).observe(this.list)
  }

  private view() {
    return this.list.querySelector<HTMLElement>('.world-picker-view')
  }

  /** Zooms the picture, keeping the point `at` (a point of the view; its middle by default) where it is. */
  private setZoom(zoom: number, at?: { x: number; y: number }) {
    const view = this.view()
    if (!view) return
    // Read before the picture is resized: resizing may clamp the scroll.
    const left = view.scrollLeft
    const top = view.scrollTop
    const before = this.zoom
    this.zoom = Math.min(MAX_PICKER_ZOOM, Math.max(1, zoom))
    if (this.zoom === before) return
    this.syncZoom()
    this.fit()
    const p = at ?? { x: view.clientWidth / 2, y: view.clientHeight / 2 }
    const k = this.zoom / before
    view.scrollLeft = (left + p.x) * k - p.x
    view.scrollTop = (top + p.y) * k - p.y
  }

  /** The zoom's figure, and which way it can still go. */
  private syncZoom() {
    this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`
    ;(this.zoomOut as HTMLButtonElement).disabled = this.zoom <= 1
    ;(this.zoomIn as HTMLButtonElement).disabled = this.zoom >= MAX_PICKER_ZOOM
  }

  /** The bar under the picture: what the pointer is on, and the zoom. */
  private foot() {
    this.syncZoom()
    return h('div', { className: 'world-picker-foot' }, this.where, h('div', { className: 'world-picker-zoom' }, this.zoomOut, this.zoomLabel, this.zoomIn))
  }

  private metaOf(tileset: string) {
    return this.sprites.get(tilesetKey(tileset))?.sprite.meta
  }

  /** The picture of the tileset shown, at the panel's width, to pick tiles from, and the list
   * to switch to another one. */
  render() {
    this.list.replaceChildren()
    this.hover = null
    const names = [...this.sprites.keys()].filter(isTileset).map(tilesetName).sort()
    this.select.replaceChildren(...names.map((n) => h('option', { value: n }, n)))
    // The one shown stays shown; otherwise the brush's, otherwise the first.
    const brush = this.world.brush?.tileset
    const name = this.shown && names.includes(this.shown) ? this.shown : brush && names.includes(brush) ? brush : (names[0] ?? null)
    this.shown = name
    this.switch.hidden = !name
    if (!name) {
      this.list.append(h('p', { className: 'muted world-picker-empty' }, 'No tilesets yet. Make one on the Pixels page, with New.'))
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
    const view = h('div', { className: 'world-picker-view' }, canvas)
    // As on the board: two fingers on a trackpad, or the wheel, scroll the picture; a pinch, or
    // ⌘, ⌥ or Ctrl with the wheel, zooms it around the pointer. The middle or right button drags it.
    view.addEventListener('wheel', (e) => {
      // A plain scroll is the browser's own, momentum and all.
      if (!(e.ctrlKey || e.metaKey || e.altKey)) return
      e.preventDefault()
      if (pinch && e.ctrlKey) return // Safari: already zoomed by gesturechange
      const r = view.getBoundingClientRect()
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.004), { x: e.clientX - r.left, y: e.clientY - r.top })
    }, { passive: false })
    // Safari reports a trackpad pinch as gestures, with a cumulative scale, from the zoom it began at.
    let pinch: { zoom0: number } | null = null
    type SafariGesture = Event & { scale: number; clientX: number; clientY: number }
    view.addEventListener('gesturestart', (e) => {
      e.preventDefault()
      pinch = { zoom0: this.zoom }
    })
    view.addEventListener('gesturechange', (e) => {
      e.preventDefault()
      if (!pinch) return
      const g = e as SafariGesture
      const r = view.getBoundingClientRect()
      this.setZoom(pinch.zoom0 * g.scale, { x: g.clientX - r.left, y: g.clientY - r.top })
    })
    view.addEventListener('gestureend', () => (pinch = null))
    view.addEventListener('contextmenu', (e) => e.preventDefault())
    let pan: { x: number; y: number; left: number; top: number } | null = null
    view.addEventListener('pointerdown', (e) => {
      if (e.button !== 1 && e.button !== 2) return
      pan = { x: e.clientX, y: e.clientY, left: view.scrollLeft, top: view.scrollTop }
      view.setPointerCapture(e.pointerId)
      e.preventDefault()
    })
    view.addEventListener('pointermove', (e) => {
      if (!pan) return
      view.scrollLeft = pan.left - (e.clientX - pan.x)
      view.scrollTop = pan.top - (e.clientY - pan.y)
    })
    view.addEventListener('pointerup', () => (pan = null))
    view.addEventListener('pointercancel', () => (pan = null))
    let start: { col: number; row: number } | null = null
    /** The tile under the pointer, or null off the tileset (the grid goes on past it, to pick nothing). */
    const cellOf = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      const cell = (r.width / sheet.width) * t
      const col = Math.floor((e.clientX - r.left) / cell)
      const row = Math.floor((e.clientY - r.top) / cell)
      const cols = Math.min(MAX_TILESET_COLUMNS, Math.floor(sheet.width / t))
      const rows = Math.floor(sheet.height / t)
      return col >= 0 && row >= 0 && col < cols && row < rows ? { col, row } : null
    }
    const pick = (a: { col: number; row: number }, b: { col: number; row: number }) =>
      this.world.setBrush({ tileset: name, col: Math.min(a.col, b.col), row: Math.min(a.row, b.row), w: Math.abs(a.col - b.col) + 1, h: Math.abs(a.row - b.row) + 1, turn: 0 })
    canvas.addEventListener('pointerdown', (e) => {
      const c = e.button === 0 ? cellOf(e) : null
      if (!c) return
      start = c
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        // Pointer already released: not important.
      }
      pick(start, start)
    })
    canvas.addEventListener('pointermove', (e) => {
      const c = cellOf(e)
      if (start) {
        if (c) pick(start, c)
        return
      }
      if (this.hover?.col === c?.col && this.hover?.row === c?.row) return
      this.hover = c
      this.drawSheets()
    })
    canvas.addEventListener('pointerleave', () => {
      this.hover = null
      this.drawSheets()
    })
    const end = () => (start = null)
    canvas.addEventListener('pointerup', end)
    canvas.addEventListener('pointercancel', end)
    this.list.append(view)
    this.renderAnimations(name)
    this.list.append(this.foot())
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

  /** Sizes the tileset pictures to the panel's whole width at the zoom, then redraws them. The
   *  canvas is backed by exactly one pixel per screen pixel and drawn without smoothing, so the
   *  pixels stay crisp at any scale: some are one screen pixel wider than others, which
   *  only shows at very small scales, where a whole-number scale would leave a wide gap. */
  fit() {
    const dpr = window.devicePixelRatio || 1
    const width = Math.floor(this.list.clientWidth * dpr)
    if (!width) return // Page or tab hidden: fitted when it shows (the panel is observed).
    // The picture is as wide as the panel at the zoom, and never shorter than the well under it:
    // the grid goes on past the tileset's last row, to the panel's bottom.
    const view = this.view()
    const well = view ? Math.floor(view.clientHeight * dpr) : 0
    for (const canvas of this.list.querySelectorAll<HTMLCanvasElement>('canvas.world-picker')) {
      const sheet = this.sheet(canvas.dataset.tileset!)
      if (!sheet) continue
      canvas.width = Math.round(width * this.zoom)
      const picture = Math.round((sheet.height * canvas.width) / sheet.width)
      canvas.height = Math.max(picture, well)
      canvas.style.width = `${canvas.width / dpr}px`
      canvas.style.height = `${canvas.height / dpr}px`
    }
    this.drawSheets()
  }

  /** Redraws the tileset pictures, with their grid, the tiles picked and the tile under the pointer. */
  private drawSheets() {
    const t = this.world.tileSize
    const b = this.world.brush
    const hv = this.hover
    for (const canvas of this.list.querySelectorAll<HTMLCanvasElement>('canvas.world-picker')) {
      const name = canvas.dataset.tileset!
      const sheet = this.sheet(name)
      if (!sheet) continue
      const ctx = canvas.getContext('2d')!
      const W = canvas.width, H = canvas.height
      const k = W / sheet.width
      const px = (v: number) => Math.round(v * k)
      const picture = px(sheet.height)
      const lw = Math.max(1, Math.round(window.devicePixelRatio || 1))
      ctx.imageSmoothingEnabled = false
      // The well, then the tileset on its checker (what is transparent shows it).
      ctx.fillStyle = WELL
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = ctx.createPattern(checker(), 'repeat')!
      ctx.fillRect(0, 0, W, picture)
      ctx.drawImage(sheet, 0, 0, W, picture)
      // The tiles picked stay bright, the others dim behind them (as Godot's tileset editor does),
      // so the pick shows on any picture.
      const picked = b && b.tileset === name && b.anim === undefined && !b.auto ? b : null
      if (picked) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)'
        ctx.fillRect(0, 0, W, picture)
        const x0 = px(picked.col * t), y0 = px(picked.row * t)
        ctx.drawImage(sheet, picked.col * t, picked.row * t, picked.w * t, picked.h * t, x0, y0, px((picked.col + picked.w) * t) - x0, px((picked.row + picked.h) * t) - y0)
      }
      // The grid: over the tileset, then fainter on the well past it, so that it fills the panel.
      const cell = px(t)
      for (let x = cell; x < W; x += cell) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
        ctx.fillRect(Math.round(x), 0, lw, picture)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
        ctx.fillRect(Math.round(x), picture, lw, H - picture)
      }
      for (let y = cell; y < H; y += cell) {
        ctx.fillStyle = y < picture ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.05)'
        ctx.fillRect(0, Math.round(y), W, lw)
      }
      // The tiles on a layer of their own are marked with its place from the bottom: painted,
      // they go on it, over or under the other layers' tiles of the cell.
      for (const c of this.metaOf(name)?.layers ?? []) {
        const layer = this.world.layers.indexOf(c.layer)
        if (layer < 0 || layer === this.world.defaultLayer) continue
        markLayer(ctx, px(c.column * t), px(c.row * t), px((c.column + 1) * t) - px(c.column * t), lw, layer + 1, false)
      }
      if (picked) {
        for (const [color, inset] of [['#000', 0], ['#fff', lw]] as const) {
          ctx.strokeStyle = color
          ctx.lineWidth = lw
          const x0 = px(picked.col * t), y0 = px(picked.row * t)
          const x1 = px((picked.col + picked.w) * t), y1 = px((picked.row + picked.h) * t)
          ctx.strokeRect(x0 + lw / 2 + inset, y0 + lw / 2 + inset, x1 - x0 - lw - 2 * inset, y1 - y0 - lw - 2 * inset)
        }
      }
      // The tile under the pointer: a white frame, drawn over the rest.
      if (hv) {
        const x0 = px(hv.col * t), y0 = px(hv.row * t)
        const x1 = px((hv.col + 1) * t), y1 = px((hv.row + 1) * t)
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = lw
        ctx.strokeRect(x0 + lw / 2, y0 + lw / 2, x1 - x0 - lw, y1 - y0 - lw)
      }
      this.showWhere(name, sheet)
    }
  }

  /** The bar's text: the tile under the pointer, else the tiles picked, else the tileset's size. */
  private showWhere(name: string, sheet: CanvasImageSource & { width: number; height: number }) {
    const t = this.world.tileSize
    const b = this.world.brush
    const hv = this.hover
    if (hv) this.where.textContent = `Column ${hv.col}, row ${hv.row}`
    else if (b && b.tileset === name && b.anim === undefined && !b.auto) this.where.textContent = `${b.w} × ${b.h} at ${b.col}, ${b.row}`
    else this.where.textContent = `${Math.min(MAX_TILESET_COLUMNS, Math.floor(sheet.width / t))} × ${Math.floor(sheet.height / t)} tiles`
  }
}
