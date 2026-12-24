// The Sounds page's grid: the sound drawn, and what the pointer does on it. As the Music page's
// (songgrid.ts, and timeline.ts for what they share): it fills the page, time goes on to the right
// under a ruler, and it scrolls and zooms on its own. It differs where a sound is not a song:
//
// - Its 24 rows are always all there, as high as the page lets them be: it scrolls sideways only.
// - It is drawn, a pixel a column: each cell has its lines. Neighbouring pixels of one sample are
//   one note, a block as long as it stays on a row, and a line where it slides to another.
// - The ruler says the time at every fourth column: a sound has no bars, and the tempo is how
//   fast its columns go by.
// - Each column's volume is a bar in a lane under the pixels, always there to be dragged.

import { withAlpha } from '../color'
import { h } from '../dialog'
import { icon } from '../icons'
import { FONT, GUTTER, RULER, bindWheel, dragScroll, gridColors, sizeCanvas } from '../timeline'
import { LOUDEST, MAX_COLUMNS, ROWS, rowNote, usedColumns, volumeAt } from '../../../runtime/sound/sfx'
import { noteName } from '../../../runtime/sound/sound'
import { sampleColor } from './samples'
import type { SoundEditor } from './sfx'

/** A column's width (CSS pixels): as the page opens, and zoomed out and in the most. */
const WIDTH = 28
const MIN_WIDTH = 8
const MAX_WIDTH = 72
/** The volumes' lane, at least: it also takes what the rows, all as high in whole pixels, leave. */
const LANE = 76
/** Over the loudest bar, and the height of a silent one. */
const LANE_TOP = 10
const SILENT = 2
/** Columns between the stronger lines, to count by, each with its time on the ruler. */
const COUNT = 4
/** The least room between two times on the ruler (CSS pixels). */
const TICK_ROOM = 56

/** What is under a point: a cell, a column's volume, or a row's name in the margin. */
type Hit = { area: 'cells' | 'names' | 'volume' | 'ruler'; col: number; row: number }

export class SoundGrid {
  readonly canvas = h('canvas', { className: 'music-canvas sound-canvas', role: 'img', 'aria-label': 'The sound: time from left to right, pitch from bottom to top, and each column’s volume under it' })
  /** Names the lane of the volumes, in the margin. */
  readonly laneName = h('span', { className: 'sound-lane-name', title: 'Volume: how loud each column is', html: icon('volume') })
  /** Horizontal scroll and the width of a column (CSS pixels). */
  private sx = 0
  private width = WIDTH
  private hover: Hit | null = null
  /** Where a stroke is: what it draws on, the cell it began in (left: it may scroll), and the pointer. */
  private drag: { area: 'cells' | 'volume'; from: string; left: boolean; x: number; y: number } | null = null
  /** The fingers on it: two pan it. */
  private readonly fingers = new Map<number, number>()
  private pan: { x: number; sx: number } | null = null
  /** Where the sound playing is, in columns, or null. */
  private at: number | null = null
  private frame = 0
  private scrollFrame = 0

  /** `hear` plays the sample in hand at a row: its name was pressed in the margin. */
  constructor(private readonly editor: SoundEditor, private readonly hear: (row: number) => void) {
    this.bindPointer()
    void document.fonts?.ready.then(() => this.draw())
  }

  /** Back to the start: another sound was opened. */
  home() {
    this.sx = 0
    this.hover = null
    this.draw()
  }

  /** The page resized. */
  fit() {
    this.clampScroll()
    this.draw()
  }

  /** The playhead goes to a column (and a part of one), kept in view; null: nothing plays. */
  play(at: number | null) {
    if (this.at === at) return
    this.at = at
    if (at !== null && !this.drag && this.editor.sound && at <= usedColumns(this.editor.sound)) {
      const x = this.x(at)
      if (x > this.canvas.clientWidth - 24 || x < GUTTER) this.sx = at * this.width - (x < GUTTER ? 0 : 24)
      this.clampScroll()
    }
    this.draw()
  }

  /** Draws it on the next frame. */
  draw() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0
      this.paint()
    })
  }

  // --- Places -------------------------------------------------------------------

  private x(col: number) {
    return GUTTER + col * this.width - this.sx
  }

  /** The rows' height, and where the volumes' lane starts. */
  private get sizes() {
    const height = this.canvas.clientHeight
    const row = Math.max(4, Math.floor((height - RULER - LANE) / ROWS))
    return { row, lane: RULER + row * ROWS, height }
  }

  private clampScroll() {
    this.sx = Math.max(0, Math.min(MAX_COLUMNS * this.width - (this.canvas.clientWidth - GUTTER), this.sx))
  }

  private zoom(width: number, x: number) {
    const at = (x - GUTTER + this.sx) / this.width
    this.width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width))
    this.sx = at * this.width - (x - GUTTER)
    this.fit()
  }

  /** What is at a point of the canvas. `row` is the volume on the lane; a stroke keeps to its `area`, past its edges. */
  private hit(x: number, y: number, area?: 'cells' | 'volume'): Hit {
    const { row, lane, height } = this.sizes
    const col = Math.max(0, Math.min(MAX_COLUMNS - 1, Math.floor((x - GUTTER + this.sx) / this.width)))
    const within = (r: number, last: number) => Math.max(0, Math.min(last, r))
    if (area === 'volume' || (!area && y >= lane && x >= GUTTER)) {
      return { area: 'volume', col, row: within(Math.round((LOUDEST * (height - y)) / (height - lane - LANE_TOP)), LOUDEST) }
    }
    const at = within(ROWS - 1 - Math.floor((y - RULER) / row), ROWS - 1)
    if (area) return { area, col, row: at }
    return { area: y < RULER || y >= lane ? 'ruler' : x < GUTTER ? 'names' : 'cells', col, row: at }
  }

  // --- Pointer --------------------------------------------------------------------

  private bindPointer() {
    const { canvas, editor } = this
    const local = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect()
      return [e.clientX - b.left, e.clientY - b.top] as const
    }
    const middle = () => [...this.fingers.values()].reduce((a, b) => a + b, 0) / this.fingers.size
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    canvas.addEventListener('pointerdown', (e) => {
      if (!editor.sound || (e.button !== 0 && e.button !== 2)) return
      e.preventDefault()
      // Drawing takes the keyboard from the list: its keys act on its rows.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      canvas.setPointerCapture(e.pointerId)
      const [x, y] = local(e)
      if (e.pointerType === 'touch') {
        this.fingers.set(e.pointerId, x)
        if (this.fingers.size > 1) {
          this.endStroke()
          this.pan = { x: middle(), sx: this.sx }
          return
        }
      }
      const { area, col, row } = this.hit(x, y)
      if (area === 'names') return this.hear(row)
      if (area === 'ruler') return
      this.drag = { area, from: `${col} ${row}`, left: false, x, y }
      if (area === 'volume') editor.downVolume(col, row)
      else editor.down(col, row, e.button === 2)
    })
    canvas.addEventListener('pointermove', (e) => {
      const [x, y] = local(e)
      if (this.fingers.has(e.pointerId)) this.fingers.set(e.pointerId, x)
      if (this.pan) {
        this.sx = this.pan.sx - (middle() - this.pan.x)
        return this.fit()
      }
      if (this.drag) {
        Object.assign(this.drag, { x, y })
        return this.stroke()
      }
      const hover = this.hit(x, y)
      canvas.style.cursor = { cells: '', names: 'pointer', volume: 'ns-resize', ruler: 'default' }[hover.area]
      if (JSON.stringify(hover) === JSON.stringify(this.hover)) return
      this.hover = hover
      this.draw()
    })
    const up = (e: PointerEvent) => {
      this.fingers.delete(e.pointerId)
      // One of them lifted, the others go on from where the grid is.
      if (this.pan) this.pan = this.fingers.size ? { x: middle(), sx: this.sx } : null
      this.endStroke()
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(type, up)
    canvas.addEventListener('pointerleave', () => {
      this.hover = null
      this.draw()
    })
    bindWheel(canvas, {
      width: () => this.width,
      zoom: (width, x) => this.zoom(width, x),
      // It goes sideways only: so does a wheel that turns up and down.
      scroll: (e) => {
        this.sx += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        this.hover = null
        this.fit()
      },
      touched: () => this.fingers.size > 0,
    })
  }

  private endStroke() {
    if (!this.drag) return
    this.drag = null
    cancelAnimationFrame(this.scrollFrame)
    this.scrollFrame = 0
    this.editor.up()
  }

  /** The stroke goes to where the pointer is. Near an edge it scrolls, and goes on with the columns
   *  that come; not before it left the cell it began in, which may be at that edge. */
  private stroke() {
    const d = this.drag!
    const { col, row } = this.hit(d.x, d.y, d.area)
    d.left ||= `${col} ${row}` !== d.from
    this.editor.move(col, row)
    if (d.left) this.scrollFrame ||= requestAnimationFrame(() => {
      this.scrollFrame = 0
      if (!this.drag) return
      const { sx } = this
      this.sx += dragScroll(d.x, GUTTER, this.canvas.clientWidth)
      this.clampScroll()
      if (this.sx === sx) return
      this.draw()
      this.stroke()
    })
  }

  // --- Drawing --------------------------------------------------------------------

  private paint() {
    const { canvas, editor, width } = this
    const s = editor.sound, ctx = canvas.getContext('2d')!
    if (!s || !sizeCanvas(canvas, ctx, () => this.clampScroll())) return
    const W = canvas.clientWidth, { row, lane, height } = this.sizes
    const C = gridColors(), px = 1 / (window.devicePixelRatio || 1)
    const X = (col: number) => this.x(col), Y = (r: number) => RULER + (ROWS - 1 - r) * row
    const first = Math.floor(this.sx / width), last = Math.min(MAX_COLUMNS, Math.ceil((this.sx + W - GUTTER) / width))
    const used = usedColumns(s), hover = this.drag ? null : this.hover
    this.laneName.style.top = `${lane}px`
    this.laneName.style.height = `${height - lane}px`
    const fill = (color: string, x: number, y: number, w: number, tall: number) => {
      ctx.fillStyle = color
      ctx.fillRect(x, y, w, tall)
    }
    const block = (color: string, x: number, y: number, w: number, tall: number) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(x, y, w, tall, Math.min(3, tall / 2, w / 2))
      ctx.fill()
    }
    const white = (alpha: number) => `rgba(255, 255, 255, ${alpha})`
    const columns = (y: number, tall: number) => {
      for (let c = first; c <= last; c++) if (c % COUNT === 0 || width >= 14) fill(white(c % COUNT ? 0.04 : 0.09), Math.round(X(c)), y, px, tall)
    }
    /** What it all stands on right of the margin, from `y`; past the end of the sound darker, as nothing plays there. */
    const past = (y: number, tall: number) => {
      if (used) fill('rgba(0, 0, 0, 0.16)', Math.max(GUTTER, X(used)), y, W, tall)
    }

    fill(C.stage, 0, 0, W, height)
    ctx.save()
    ctx.beginPath()
    ctx.rect(GUTTER, RULER, W - GUTTER, height - RULER)
    ctx.clip()

    // --- The cells: a line under every row, stronger under each C, where an octave starts.
    for (let r = 0; r < ROWS; r++) fill(white(r % 5 ? 0.04 : 0.13), GUTTER, Y(r) + row - px, W, px)
    columns(RULER, lane - RULER)
    past(RULER, lane - RULER)
    if (hover?.area === 'cells' || hover?.area === 'names') fill(white(0.035), GUTTER, Y(hover.row), W, row)
    if (hover?.area === 'cells' && editor.tool === 'pencil') block(withAlpha(sampleColor(editor.instrument), 0.35), X(hover.col) + 1, Y(hover.row) + 1, width - 2, row - 2)
    for (const p of s.instruments) this.notes(ctx, p.pitch, sampleColor(p.instrument), X, Y, row, first, last, block)
    if (!s.instruments.length) {
      ctx.font = FONT.replace('10px', '13px')
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = C.muted
      ctx.fillText(editor.tool === 'pencil' ? 'Click to place a pixel, drag to draw the sound' : 'Pick the pencil to draw the sound', GUTTER + (W - GUTTER) / 2, RULER + (lane - RULER) / 2)
    }

    // --- The volumes: a bar for each column of the sound.
    fill(C.panel, GUTTER, lane, W, height - lane)
    columns(lane, height - lane)
    past(lane, height - lane)
    const bar = (color: string, col: number, v: number) => {
      const tall = Math.max(SILENT, ((height - lane - LANE_TOP) * v) / LOUDEST)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(X(col) + 1, height - tall, width - 2, tall, [Math.min(3, tall / 2), Math.min(3, tall / 2), 0, 0])
      ctx.fill()
    }
    const over = this.drag?.area === 'volume' ? this.hit(this.drag.x, this.drag.y, 'volume') : hover?.area === 'volume' ? hover : null
    if (hover?.area === 'volume') bar(white(0.08), hover.col, hover.row)
    for (let c = first; c < Math.min(last, used); c++) bar(withAlpha(C.text, over?.col === c ? 0.5 : 0.22), c, volumeAt(s, c))
    ctx.restore()

    // --- The margin: each C named, and the row under the pointer.
    fill(C.stage, 0, RULER, GUTTER, lane - RULER)
    fill(C.panel, 0, lane, GUTTER, height - lane)
    ctx.font = FONT
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    const named = hover?.area === 'cells' || hover?.area === 'names' ? hover.row : null
    for (let r = 0; r < ROWS; r++) {
      if (r % 5 === 0) fill(white(0.13), 0, Y(r) + row - px, GUTTER, px)
      if (r % 5 && r !== named) continue
      ctx.fillStyle = r === named ? C.text : C.muted
      ctx.fillText(noteName(rowNote(r)), GUTTER - 8, Y(r) + row / 2 + 0.5)
    }
    fill(C.line, 0, lane, W, px)
    fill(C.line, GUTTER - px, RULER, px, height - RULER)

    // --- The ruler: the time, and the end of the sound.
    fill(C.panel, 0, 0, W, RULER)
    fill(C.line, 0, RULER - px, W, px)
    ctx.save()
    ctx.beginPath()
    ctx.rect(GUTTER, 0, W - GUTTER, RULER)
    ctx.clip()
    ctx.textAlign = 'left'
    let every = COUNT
    while (every * width < TICK_ROOM) every *= 2
    for (let col = Math.floor(first / every) * every; col <= last; col += every) {
      ctx.fillStyle = col < used ? C.muted : withAlpha(C.muted, 0.4)
      ctx.fillText(col ? `${(col / s.tempo).toFixed(2)} s` : '0', X(col) + 7, RULER / 2 - 2)
      fill(white(0.13), Math.round(X(col)), RULER - 6, px, 6)
    }
    if (used) fill(C.muted, Math.round(X(used)) - px, 6, 1.5, RULER - 6)
    ctx.restore()

    // --- The playhead.
    if (this.at !== null && X(this.at) >= GUTTER) fill(C.text, Math.round(X(this.at)), RULER - 8, 1.5, height - RULER + 8)
  }

  /** One sample's notes: a block for as long as it stays on a row, a line to the next where it slides. */
  private notes(ctx: CanvasRenderingContext2D, pitch: readonly (number | null)[], color: string, X: (col: number) => number, Y: (row: number) => number, row: number, first: number, last: number, block: (color: string, x: number, y: number, w: number, tall: number) => void) {
    const blocks: [number, number, number][] = []
    for (let c = 0; c < pitch.length; ) {
      const r = pitch[c]
      let end = c + 1
      if (r !== null) {
        while (pitch[end] === r) end++
        if (end >= first - 1 && c <= last + 1) blocks.push([r, c, end])
      }
      c = end
    }
    ctx.strokeStyle = withAlpha(color, 0.45)
    ctx.lineWidth = Math.max(2, Math.min(this.width, row) * 0.3)
    ctx.beginPath()
    for (const [r, , end] of blocks) {
      const to = pitch[end]
      if (to == null) continue
      ctx.moveTo(X(end - 0.5), Y(r) + row / 2)
      ctx.lineTo(X(end + 0.5), Y(to) + row / 2)
    }
    ctx.stroke()
    for (const [r, from, end] of blocks) block(color, X(from) + 1, Y(r) + 1, (end - from) * this.width - 2, row - 2)
  }
}
