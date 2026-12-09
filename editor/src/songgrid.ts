// The Music page's grid: the song drawn (time from left to right, notes from bottom to top,
// the drums' rows under them, the ruler on top), and what the pointer does on it. It scrolls
// and zooms on its own; what it changes is the song, through the editor (music.ts).

import { h, toast } from './dialog'
import type { Instruments } from './instruments'
import type { Bars, MusicEditor } from './music'
import type { MusicPlayer } from './musicplayer'
import { HIGHEST, LOWEST, DEFAULT_TIME, TIMES, noteEnd, noteName, songSteps, type Note } from '../../runtime/sound'

/** What the grid needs from its page. */
export interface SongGridHost {
  readonly editor: MusicEditor
  readonly instruments: Instruments
  readonly player: MusicPlayer
  /** Plays a note alone, as it is placed or moved. */
  hear(pitch: number | null, length: number, part: number): void
  /** Where playing starts moved while playing: playing starts again from there. */
  replay(): void
}

/** Each instrument's color, by its place in the song: no setting, always told apart. */
const COLORS = ['#41a6f6', '#ffcd75', '#a7f070', '#ef7d57', '#73eff7', '#e0566b', '#c49cf2', '#94b0c2']
export const instrumentColor = (i: number) => COLORS[i % COLORS.length]

/** The grid's sizes, in CSS pixels. */
const RULER = 28
/** The keyboard on the left: wide enough for a piano's keys, and the drums' names. */
const GUTTER = 72
const ROW = 14
const LANE = 28
const MIN_STEP = 6
const MAX_STEP = 48
/** How close to the end of a note the pencil resizes it rather than moving it. */
const EDGE = 6
/** CSS pixels a pointer moves on the ruler before a click becomes a drag (selecting bars). */
const DRAG = 4
/**
 * Dragging this close to an edge of the grid (CSS pixels), or past it, scrolls it: slowly at
 * the edge, faster further out. Inside the edge, so that it works full screen too, where the
 * pointer cannot leave the window.
 */
const SCROLL_ZONE = 24
/** Pixels scrolled per frame, for each pixel into the zone; and at most. */
const SCROLL_RATE = 0.4
const SCROLL_MAX = 40
/**
 * The + and − buttons in the ruler, at the right end of the flag's bar (of the bars selected):
 * their size, and where each starts before that end (CSS pixels).
 */
const BAR_BUTTON = 18
const MINUS_AT = BAR_BUTTON + 4
const PLUS_AT = MINUS_AT + BAR_BUTTON + 3
/** Bars of grid after the end of the song, to paint further. */
const AFTER = 2
const ROWS = HIGHEST - LOWEST + 1
/** The black keys, by their place in the octave from C: their rows are a little darker. */
const BLACK = new Set([1, 3, 6, 8, 10])
const isBlack = (pitch: number) => BLACK.has(pitch % 12)
/** The grid's text: the editor's font. */
const FONT = "500 10px 'Hanken Grotesk', -apple-system, BlinkMacSystemFont, system-ui, sans-serif"

/** What is under a point of the grid. */
type Hit =
  | { area: 'ruler'; step: number }
  | { area: 'gutter' | 'lane'; step: number; lane: number; part: number | undefined }
  | { area: 'keys' | 'notes'; step: number; pitch: number }

/** What a pointer is doing on the grid, from down to up. */
type Drag =
  | { kind: 'length'; note: Note; from: number }
  | { kind: 'move'; notes: Note[]; from: Map<Note, { step: number; pitch: number | null }>; step: number; pitch: number; heard: number | null; moved: boolean; picked: Note | null }
  | { kind: 'erase' }
  | { kind: 'box'; step: number; pitch: number | null; to: { step: number; pitch: number | null }; lane: boolean }
  | { kind: 'hits'; part: number; add: boolean; done: Set<number>; last: number | null }
  | { kind: 'ruler'; step: number; x: number; moved: boolean }
  | { kind: 'bars'; origin: Bars; step: number; moved: boolean }
  | { kind: 'pan'; x: number; y: number; sx: number; sy: number }

export class SongGrid {
  readonly canvas = h('canvas', { className: 'music-canvas' })
  /** Horizontal and vertical scroll of the grid, and its zoom (CSS pixels per step). */
  sx = 0
  sy = 0
  private stepWidth = 18
  private drag: Drag | null = null
  private hover: { step: number; pitch: number | null; lane: number | null } | null = null
  /** The instrument hovered in the list: its notes are shown in its color. */
  private shown: number | null = null
  private readonly pointers = new Map<number, { x: number; y: number }>()
  /** Where the pointer is while dragging, and the frame that scrolls when it is near an edge. */
  private dragAt: { x: number; y: number } | null = null
  /** The + or − next to the flag under the pointer. */
  private barButton: 'add' | 'remove' | null = null
  /**
   * The pointer is on the ruler (or last pressed it): + and − show only then, or with bars
   * selected, so that the ruler is only numbers until it is used.
   */
  private rulerHot = false
  private scrollFrame = 0

  constructor(private readonly host: SongGridHost) {
    this.bindPointer()
    // The labels are in the editor's font, which may come after the first drawing.
    void document.fonts?.ready.then(() => this.draw())
  }

  private get editor() {
    return this.host.editor
  }

  private get instruments() {
    return this.host.instruments
  }

  private get player() {
    return this.host.player
  }

  private hear(pitch: number | null, length: number, part = this.editor.selected) {
    this.host.hear(pitch, length, part)
  }

  /** Sized again (the page resized), then drawn. */
  fit() {
    this.clampScroll()
    this.draw()
  }

  /** While playing: keeps the playhead in view, and draws it. */
  follow(at: number) {
    const x = GUTTER + at * this.stepWidth - this.sx
    const w = this.canvas.clientWidth
    if (!this.drag && (x > w - 24 || x < GUTTER)) this.sx = Math.max(0, at * this.stepWidth - 24)
    this.draw()
  }

  /** The drums, in the order of the rows under the notes. */
  private lanes(): number[] {
    const song = this.editor.song
    if (!song) return []
    return song.instruments.map((t, i) => (this.instruments.isDrum(t.instrument) ? i : -1)).filter((i) => i >= 0)
  }

  private get lanesHeight() {
    return this.lanes().length * LANE
  }

  /** The top of the drum rows (CSS pixels). */
  private get lanesTop() {
    return this.canvas.clientHeight - this.lanesHeight
  }

  /** Steps in a bar and in a beat of the open song. */
  get bar(): number {
    return TIMES[this.editor.song?.time ?? DEFAULT_TIME].bar
  }

  get beat(): number {
    return TIMES[this.editor.song?.time ?? DEFAULT_TIME].beat
  }

  /** How many steps the grid shows: the song and a little more, at least the canvas. */
  private get gridSteps() {
    const song = this.editor.song
    const bar = this.bar
    const steps = song ? songSteps(song) + AFTER * bar : bar
    const visible = Math.ceil((this.canvas.clientWidth - GUTTER + this.sx) / this.stepWidth)
    return Math.max(steps, Math.ceil(visible / bar) * bar)
  }

  clampScroll() {
    const notesHeight = this.lanesTop - RULER
    this.sy = Math.max(0, Math.min(ROWS * ROW - notesHeight, this.sy))
    if (ROWS * ROW < notesHeight) this.sy = 0
    this.sx = Math.max(0, this.sx)
  }

  /** Scrolls so the notes (or C5, when there are none) are in the middle. */
  centerOnNotes() {
    const song = this.editor.song
    const pitches = song?.instruments.flatMap((t) => t.notes.map((n) => n.pitch).filter((p): p is number => p !== null)) ?? []
    const mid = pitches.length ? (pitches.reduce((a, b) => Math.min(a, b)) + pitches.reduce((a, b) => Math.max(a, b))) / 2 : 72
    const notesHeight = (this.canvas.clientHeight || 400) - this.lanesHeight - RULER
    this.sy = (HIGHEST - mid) * ROW - notesHeight / 2
    this.clampScroll()
  }

  /** What is under a point of the canvas (CSS pixels). */
  private at(x: number, y: number): Hit {
    const step = Math.floor((x - GUTTER + this.sx) / this.stepWidth)
    if (y < RULER) return { area: 'ruler', step: Math.max(0, step) }
    if (y >= this.lanesTop && this.lanes().length) {
      const lane = Math.max(0, Math.min(this.lanes().length - 1, Math.floor((y - this.lanesTop) / LANE)))
      return { area: x < GUTTER ? 'gutter' : 'lane', step, lane, part: this.lanes()[lane] }
    }
    const pitch = HIGHEST - Math.floor((y - RULER + this.sy) / ROW)
    return { area: x < GUTTER ? 'keys' : 'notes', step, pitch: Math.max(LOWEST, Math.min(HIGHEST, pitch)) }
  }

  private local(e: PointerEvent | WheelEvent) {
    const r = this.canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  // --- Pointer --------------------------------------------------------------------

  private bindPointer() {
    const c = this.canvas
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      const p = this.local(e)
      // A mouse is one pointer: one left behind (its release lost) must not make this a pinch.
      if (e.pointerType !== 'touch') {
        this.pointers.clear()
        if (this.drag) this.endDrag()
      }
      this.pointers.set(e.pointerId, p)
      try {
        c.setPointerCapture(e.pointerId)
      } catch {}
      // Two fingers: the grid scrolls, whatever the tool.
      if (this.pointers.size === 2) {
        if (this.drag && this.drag.kind !== 'pan') this.editor.end()
        const m = this.middle()
        this.drag = { kind: 'pan', x: m.x, y: m.y, sx: this.sx, sy: this.sy }
        return
      }
      if (this.pointers.size > 2) return
      this.down(p.x, p.y, e)
    })
    c.addEventListener('pointermove', (e) => {
      const p = this.local(e)
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p)
      if (this.drag?.kind === 'pan') {
        const m = this.middle()
        this.sx = this.drag.sx - (m.x - this.drag.x)
        this.sy = this.drag.sy - (m.y - this.drag.y)
        this.clampScroll()
        return this.draw()
      }
      if (this.drag) {
        this.dragAt = p
        this.autoScroll()
        return this.moveDrag(p.x, p.y)
      }
      this.hoverAt(p.x, p.y)
    })
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId)
      if (this.drag?.kind === 'pan') {
        if (!this.pointers.size) this.drag = null
        return
      }
      if (this.drag) this.endDrag()
    }
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('lostpointercapture', (e) => {
      if (this.pointers.has(e.pointerId)) up(e)
    })
    c.addEventListener('pointerleave', () => {
      if (this.drag) return
      this.hover = null
      this.barButton = null
      this.rulerHot = false
      this.draw()
    })
    c.addEventListener('wheel', (e) => {
      e.preventDefault()
      const p = this.local(e)
      if (pinch && e.ctrlKey) return // Safari: already zoomed by gesturechange
      if (e.ctrlKey || e.metaKey) {
        // Pinch (other browsers) or ⌘ + wheel.
        return this.zoomAt(this.stepWidth * Math.exp(-e.deltaY * 0.01), p.x)
      } else {
        this.sx += e.shiftKey ? e.deltaY : e.deltaX
        if (!e.shiftKey) this.sy += e.deltaY
      }
      this.clampScroll()
      this.draw()
    }, { passive: false })

    // Safari (macOS) reports a trackpad pinch as GestureEvents with a cumulative `scale`,
    // not as ctrl + wheel. On iPad the fingers are touch pointers already: ignored here.
    type SafariGesture = Event & { scale: number; clientX: number; clientY: number }
    let pinch: { width: number; x: number } | null = null
    c.addEventListener('gesturestart', (e) => {
      if (this.pointers.size) return
      const g = e as SafariGesture
      pinch = { width: this.stepWidth, x: g.clientX - c.getBoundingClientRect().left }
    })
    c.addEventListener('gesturechange', (e) => {
      if (pinch && !this.pointers.size) this.zoomAt(pinch.width * (e as SafariGesture).scale, pinch.x)
    })
    c.addEventListener('gestureend', () => (pinch = null))
  }

  /** Zooms the time to `width` CSS pixels per step, the step under `x` staying there. */
  private zoomAt(width: number, x: number) {
    const at = (x - GUTTER + this.sx) / this.stepWidth
    this.stepWidth = Math.max(MIN_STEP, Math.min(MAX_STEP, width))
    this.sx = at * this.stepWidth - (x - GUTTER)
    this.clampScroll()
    this.draw()
  }

  private middle() {
    const ps = [...this.pointers.values()]
    return { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length }
  }

  private down(x: number, y: number, e: PointerEvent) {
    const ed = this.editor
    const song = ed.song
    if (!song) return
    const hit = this.at(x, y)
    this.rulerHot = hit.area === 'ruler'
    if (hit.area === 'ruler') {
      const button = this.barButtonAt(x, y)
      if (button === 'add') return ed.addBar()
      if (button === 'remove') return ed.removeBars()
      // In the bars selected: they move. Anywhere else: a click sets where playing starts, a
      // drag selects bars.
      const b = ed.bars
      if (b && hit.step >= b.from && hit.step < b.to) {
        ed.begin()
        this.drag = { kind: 'bars', origin: b, step: hit.step, moved: false }
      } else this.drag = { kind: 'ruler', step: hit.step, x, moved: false }
      return
    }
    if (hit.area === 'keys') return this.hear(hit.pitch, 4)
    if (hit.area === 'gutter') {
      if (hit.part !== undefined) ed.select(hit.part)
      return
    }
    if (!song.instruments.length) return toast('Add an instrument to play notes: + next to Instruments.')

    if (hit.area === 'lane') {
      const part = hit.part
      if (part === undefined) return
      ed.select(part)
      if (ed.tool === 'select') {
        this.drag = { kind: 'box', step: hit.step, pitch: null, to: { step: hit.step, pitch: null }, lane: true }
        return this.draw()
      }
      const there = ed.noteAt(hit.step, null, part)
      const add = ed.tool === 'pencil' && !there
      ed.begin()
      this.drag = { kind: 'hits', part, add, done: new Set(), last: null }
      this.paintHit(hit.step)
      return
    }

    // The notes, for an instrument that has them.
    if (hit.area !== 'notes') return
    if (ed.drum) {
      toast(`The ${ed.current!.instrument} plays on its row, under the notes.`)
      return
    }
    const note = ed.noteAt(hit.step, hit.pitch)
    if (ed.tool === 'eraser') {
      ed.begin()
      this.drag = { kind: 'erase' }
      if (note) ed.remove([note])
      return
    }
    // A click on a note selects it, with the pencil as with Select; ⇧ adds it or takes it
    // away. Dragging it moves every note selected.
    if (note && e.shiftKey) {
      if (ed.pick(note, true)) this.startMove([...ed.selection], hit.step, hit.pitch, null)
      return
    }
    if (ed.tool === 'select') {
      if (note) {
        ed.pick(note)
        return this.startMove([...ed.selection], hit.step, hit.pitch, note)
      }
      this.drag = { kind: 'box', step: hit.step, pitch: hit.pitch, to: { step: hit.step, pitch: hit.pitch }, lane: false }
      return this.draw()
    }
    // The pencil: a note's end lengthens it, its body selects and moves it, an empty cell
    // places one (and leaves the selection, unless ⇧ is held).
    if (note) {
      const endX = GUTTER + noteEnd(note) * this.stepWidth - this.sx
      if (endX - x <= EDGE && note.pitch !== null) {
        ed.selection = new Set([note])
        ed.begin()
        this.drag = { kind: 'length', note, from: note.step }
        return
      }
      ed.pick(note)
      return this.startMove([...ed.selection], hit.step, hit.pitch, note)
    }
    if (!e.shiftKey) ed.deselect()
    ed.begin()
    const placed = ed.place(hit.step, hit.pitch)
    if (!placed) return ed.end()
    this.hear(placed.pitch, placed.length)
    this.drag = { kind: 'length', note: placed, from: placed.step }
  }

  /** picked: the note clicked, which becomes the selection alone if the click does not drag. */
  private startMove(notes: Note[], step: number, pitch: number, picked: Note | null) {
    this.editor.begin()
    const from = new Map(notes.map((n) => [n, { step: n.step, pitch: n.pitch }]))
    this.drag = { kind: 'move', notes, from, step, pitch, heard: pitch, moved: false, picked }
  }

  /** Paints (or clears) the hits from the last step reached to this one: a fast drag skips none. */
  private paintHit(step: number) {
    const d = this.drag
    if (d?.kind !== 'hits') return
    const from = d.last ?? step
    d.last = step
    for (let s = Math.min(from, step); s <= Math.max(from, step); s++) {
      if (d.done.has(s) || s < 0) continue
      d.done.add(s)
      const there = this.editor.noteAt(s, null, d.part)
      if (d.add && !there) {
        this.editor.toggleHit(d.part, s)
        if (s === step) this.hear(null, 1, d.part)
      } else if (!d.add && there) this.editor.toggleHit(d.part, s)
    }
  }

  private moveDrag(x: number, y: number) {
    const d = this.drag!
    const ed = this.editor
    const hit = this.at(x, Math.max(RULER, Math.min(this.lanesTop - 1, y)))
    if (d.kind === 'ruler' || d.kind === 'bars') {
      const step = this.at(x, 0).step
      const bar = this.bar
      // Selecting: as soon as the pointer really moves, even within one bar (that bar alone).
      if (d.kind === 'ruler') {
        if (!d.moved && Math.abs(x - d.x) < DRAG) return
        d.moved = true
        return ed.selectBars(d.step, step)
      }
      if (!d.moved && Math.floor(step / bar) === Math.floor(d.step / bar)) return
      d.moved = true
      // By whole bars: a section stays on the bars.
      return ed.moveBars(d.origin, (Math.floor(step / bar) - Math.floor(d.step / bar)) * bar)
    }
    if (d.kind === 'hits') {
      const lane = this.at(x, Math.max(this.lanesTop, y))
      return this.paintHit(lane.step)
    }
    if (d.kind === 'erase') {
      if (hit.area !== 'notes') return
      const note = ed.noteAt(hit.step, hit.pitch)
      if (note) ed.remove([note])
      return
    }
    if (d.kind === 'length') {
      const step = Math.floor((x - GUTTER + this.sx) / this.stepWidth)
      ed.resize(d.note, step - d.from + 1)
      return
    }
    if (d.kind === 'move') {
      if (hit.area !== 'notes' && hit.area !== 'keys') return
      const ds = hit.step - d.step
      const dp = hit.pitch - d.pitch
      if (!ds && !dp && !d.moved) return
      d.moved = true
      ed.move(d.notes, d.from, ds, dp)
      if (d.notes.length === 1 && d.notes[0].pitch !== d.heard) {
        d.heard = d.notes[0].pitch
        this.hear(d.heard, d.notes[0].length)
      }
      return
    }
    if (d.kind === 'box') {
      const to = d.lane ? this.at(x, this.lanesTop) : hit
      d.to = { step: to.step, pitch: d.lane || !('pitch' in to) ? null : (to.pitch ?? null) }
      this.draw()
    }
  }

  /**
   * Scrolls the grid while a drag is near or past its edges, every frame, and goes on with the
   * drag where the pointer now is over the song: the selection, the notes moved follow. Up and
   * down only over the notes (the ruler and the drums' rows are as high as they are).
   */
  private autoScroll() {
    if (this.scrollFrame) return
    const frame = () => {
      this.scrollFrame = 0
      const d = this.drag
      const p = this.dragAt
      if (!d || d.kind === 'pan' || !p) return
      const speed = (into: number) => (into <= 0 ? 0 : Math.min(SCROLL_MAX, into * SCROLL_RATE))
      const W = this.canvas.clientWidth
      const vx = speed(GUTTER + SCROLL_ZONE - p.x) ? -speed(GUTTER + SCROLL_ZONE - p.x) : speed(p.x - (W - SCROLL_ZONE))
      const vertical = d.kind === 'move' || d.kind === 'erase' || (d.kind === 'box' && !d.lane)
      const vy = !vertical ? 0 : speed(RULER + SCROLL_ZONE - p.y) ? -speed(RULER + SCROLL_ZONE - p.y) : speed(p.y - (this.lanesTop - SCROLL_ZONE))
      const sx = this.sx
      const sy = this.sy
      // Not further right than the grid goes (the song and a few bars after it).
      const song = this.editor.song
      const end = ((song ? songSteps(song) : 0) + AFTER * this.bar) * this.stepWidth - (W - GUTTER)
      this.sx = Math.min(this.sx + vx, Math.max(sx, end))
      this.sy += vy
      this.clampScroll()
      // Against an edge of the song: nothing left to scroll, until the pointer moves again.
      if (this.sx === sx && this.sy === sy) return
      this.moveDrag(p.x, p.y)
      this.draw()
      this.scrollFrame = requestAnimationFrame(frame)
    }
    this.scrollFrame = requestAnimationFrame(frame)
  }

  private endDrag() {
    const d = this.drag!
    this.drag = null
    this.dragAt = null
    cancelAnimationFrame(this.scrollFrame)
    this.scrollFrame = 0
    const ed = this.editor
    if (d.kind === 'box') {
      ed.selectRange(d.step, d.to.step, d.pitch, d.to.pitch)
      return
    }
    if (d.kind === 'move' && !d.moved && d.picked) {
      // A click on a note, without dragging: it alone is selected, and played.
      if (ed.selection.size > 1) ed.selection = new Set([d.picked])
      if (ed.tool === 'pencil') this.hear(d.picked.pitch, d.picked.length)
    }
    if (d.kind === 'ruler' || (d.kind === 'bars' && !d.moved)) {
      if (!d.moved) {
        ed.deselect()
        this.setStart(d.step)
      }
      if (d.kind === 'ruler') return
    }
    ed.end()
  }

  /** Where + and − are: the right end of the bars selected, or of the flag's bar (canvas x). */
  private barButtonsEnd(): number | null {
    const ed = this.editor
    if (!ed.song || (!this.rulerHot && !ed.bars)) return null
    const end = ed.bars ? ed.bars.to : Math.floor(ed.start / this.bar) * this.bar + this.bar
    const x = GUTTER + end * this.stepWidth - this.sx
    // Scrolled out of view, or too narrow for them (zoomed out a lot): none.
    return x - PLUS_AT < GUTTER || this.bar * this.stepWidth < PLUS_AT + 30 ? null : x
  }

  /** The + or − at a point of the canvas. */
  private barButtonAt(x: number, y: number): 'add' | 'remove' | null {
    const end = this.barButtonsEnd()
    if (y < 0 || y >= RULER || end === null) return null
    if (x >= end - PLUS_AT - 2 && x < end - PLUS_AT + BAR_BUTTON + 1) return 'add'
    if (x >= end - MINUS_AT - 1 && x < end - MINUS_AT + BAR_BUTTON + 2) return 'remove'
    return null
  }

  private hoverAt(x: number, y: number) {
    const hot = y >= 0 && y < RULER
    if (hot !== this.rulerHot) {
      this.rulerHot = hot
      this.draw()
    }
    const button = this.barButtonAt(x, y)
    if (button !== this.barButton) {
      this.barButton = button
      this.draw()
    }
    const hit = this.at(x, y)
    const next = hit.area === 'notes' ? { step: hit.step, pitch: hit.pitch, lane: null } : hit.area === 'lane' && hit.lane !== undefined ? { step: hit.step, pitch: null, lane: hit.lane } : null
    const same = JSON.stringify(next) === JSON.stringify(this.hover)
    this.hover = next
    // The cursor: resizing at the end of a note, with the pencil.
    let cursor = ''
    const b = this.editor.bars
    if (button) cursor = 'pointer'
    else if (hit.area === 'ruler') cursor = b && hit.step >= b.from && hit.step < b.to ? 'grab' : 'pointer'
    else if (hit.area === 'notes' && this.editor.tool === 'pencil' && !this.editor.drum) {
      const note = this.editor.noteAt(hit.step, hit.pitch)
      if (note && GUTTER + noteEnd(note) * this.stepWidth - this.sx - x <= EDGE) cursor = 'ew-resize'
      else if (note) cursor = 'grab'
    }
    this.canvas.style.cursor = cursor
    if (!same) this.draw()
  }

  private setStart(step: number) {
    const song = this.editor.song
    if (!song) return
    // On the start of a bar, up to the end of the song itself, so that a paste can go after its
    // last note; playing from there wraps to the beginning (MusicPlayer loops `from` over the song).
    const bar = this.bar
    this.editor.start = Math.max(0, Math.min(songSteps(song), Math.floor(step / bar) * bar))
    if (this.player.playing) this.host.replay()
    this.draw()
  }

  /** Outlines an instrument's notes in its color (hovered in the list), or none. */
  show(part: number | null) {
    if (this.shown === part) return
    this.shown = part
    this.draw()
  }

  private colors() {
    const css = getComputedStyle(document.documentElement)
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
    return { stage: v('--stage-bg', '#202028'), panel: v('--panel', '#1e1e26'), line: v('--line', '#33333f'), text: v('--text', '#e8e8ee'), muted: v('--muted', '#8a8a99'), accent: v('--accent', '#41a6f6'), bg: v('--bg', '#16161c') }
  }

  /**
   * Drawn calm: the rows are the keys of a piano (the black keys' a little darker), with a line
   * only under each C, where an octave starts; the columns have a line at every bar, a fainter
   * one at every beat, and one at every step only when zoomed in enough to aim at it. The
   * instrument edited is in its color; the others are there in theirs too, faint, so that each
   * can be told apart and none is mistaken for the one edited.
   */
  draw() {
    const ctx = this.canvas.getContext('2d')
    const song = this.editor.song
    if (!ctx || !song) return
    const ed = this.editor
    const dpr = window.devicePixelRatio || 1
    const W = this.canvas.clientWidth
    const H = this.canvas.clientHeight
    if (!W || !H) return
    // Sized here: the canvas may just have shown (a first song), with no resize to tell.
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr)
      this.canvas.height = Math.round(H * dpr)
      this.clampScroll()
    }
    const C = this.colors()
    const SW = this.stepWidth
    const px = 1 / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = C.stage
    ctx.fillRect(0, 0, W, H)

    const steps = songSteps(song)
    const total = this.gridSteps
    const lanes = this.lanes()
    const lanesTop = this.lanesTop
    const X = (step: number) => GUTTER + step * SW - this.sx
    const Y = (pitch: number) => RULER + (HIGHEST - pitch) * ROW - this.sy
    const first = Math.max(0, Math.floor(this.sx / SW))
    const last = Math.min(total, Math.ceil((this.sx + W - GUTTER) / SW))
    const bar = this.bar
    const beat = this.beat
    const sel = ed.bars
    // Every pitch on screen, top to bottom.
    const top = Math.min(HIGHEST, HIGHEST - Math.floor(this.sy / ROW))
    const bottom = Math.max(LOWEST, HIGHEST - Math.ceil((this.sy + lanesTop - RULER) / ROW))
    /** The columns' lines, from `y` down `h`: bars, beats, and steps when zoomed in. */
    const columns = (y: number, h: number) => {
      if (SW >= 14) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.025)'
        for (let s = first; s <= last; s++) if (s % beat) ctx.fillRect(Math.round(X(s)), y, px, h)
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
      for (let s = Math.ceil(first / beat) * beat; s <= last; s += beat) if (s % bar) ctx.fillRect(Math.round(X(s)), y, px, h)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.13)'
      for (let s = Math.ceil(first / bar) * bar; s <= last; s += bar) ctx.fillRect(Math.round(X(s)), y, px, h)
    }
    const block = (x: number, y: number, w: number, h: number, fill: string) => {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, Math.min(3, h / 2, w / 2))
      ctx.fill()
    }
    const ring = (x: number, y: number, w: number, h: number) => {
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.roundRect(x - 1.5, y - 1.5, w + 3, h + 3, Math.min(4.5, h / 2 + 1.5))
      ctx.stroke()
    }
    // After the end of the song: darker, it does not play. Up to the right edge, wherever the
    // end is (scrolled past, it is left of the view: a width of W would stop short).
    const end = Math.max(GUTTER, X(steps))

    // --- The notes' area.
    ctx.save()
    ctx.beginPath()
    ctx.rect(GUTTER, RULER, W - GUTTER, lanesTop - RULER)
    ctx.clip()
    // The black keys' rows, and a line under every C (where an octave starts).
    ctx.fillStyle = 'rgba(0, 0, 0, 0.13)'
    for (let p = bottom; p <= top; p++) if (isBlack(p)) ctx.fillRect(GUTTER, Y(p), W, ROW)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
    for (let p = bottom; p <= top; p++) if (p % 12 === 5) ctx.fillRect(GUTTER, Math.round(Y(p) + ROW) - px, W, px)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)'
    for (let p = bottom; p <= top; p++) if (p % 12 === 0) ctx.fillRect(GUTTER, Math.round(Y(p) + ROW) - px, W, px)
    columns(RULER, lanesTop - RULER)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)'
    ctx.fillRect(end, RULER, W - end, lanesTop - RULER)

    // The bars selected: a band across every instrument.
    if (sel) {
      ctx.fillStyle = withAlpha(C.accent, 0.06)
      ctx.fillRect(X(sel.from), RULER, (sel.to - sel.from) * SW, lanesTop - RULER)
    }

    // The row under the pointer, and the note the pencil would place there.
    if (this.hover && this.hover.pitch !== null && !ed.drum && !this.drag) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)'
      ctx.fillRect(GUTTER, Y(this.hover.pitch), W, ROW)
      if (ed.tool === 'pencil' && !ed.noteAt(this.hover.step, this.hover.pitch)) {
        block(X(this.hover.step) + 1, Y(this.hover.pitch) + 1, Math.max(3, ed.length * SW - 2), ROW - 2, withAlpha(instrumentColor(ed.selected), 0.35))
      }
    }

    // The others first, faint in their own colors; then the selected instrument, solid. The
    // one hovered in the list, last, as outlines of its color. Bars selected: every
    // instrument's notes there are selected, so solid and ringed.
    const pitched = (i: number) => !!song.instruments[i] && !this.instruments.isDrum(song.instruments[i].instrument)
    const visible = (n: Note) => n.pitch !== null && noteEnd(n) >= first && n.step <= last
    const inBars = (n: Note) => !!sel && n.step >= sel.from && n.step < sel.to
    const selected = (n: Note) => ed.selection.has(n) || inBars(n)
    const rect = (n: Note) => [X(n.step) + 1, Y(n.pitch!) + 1, Math.max(3, n.length * SW - 2), ROW - 2] as const
    song.instruments.forEach((t, i) => {
      if (i === ed.selected || !pitched(i)) return
      for (const n of t.notes) {
        if (!visible(n)) continue
        const [x, y, w, h] = rect(n)
        if (inBars(n)) {
          block(x, y, w, h, instrumentColor(i))
          ring(x, y, w, h)
          continue
        }
        // Faint, and outlined in its color: its hue reads, and it reads as not the one edited.
        block(x, y, w, h, withAlpha(instrumentColor(i), 0.1))
        ctx.strokeStyle = withAlpha(instrumentColor(i), 0.4)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, Math.min(2.5, w / 2))
        ctx.stroke()
      }
    })
    if (pitched(ed.selected)) {
      for (const n of song.instruments[ed.selected].notes) {
        if (!visible(n)) continue
        const [x, y, w, h] = rect(n)
        block(x, y, w, h, instrumentColor(ed.selected))
        if (selected(n)) ring(x, y, w, h)
      }
    }
    const shown = this.shown
    if (shown !== null && shown !== ed.selected && pitched(shown)) {
      ctx.lineWidth = 1.5
      ctx.strokeStyle = instrumentColor(shown)
      for (const n of song.instruments[shown].notes) {
        if (!visible(n)) continue
        const [x, y, w, h] = rect(n)
        ctx.beginPath()
        ctx.roundRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5, 2.5)
        ctx.stroke()
      }
    }
    // A song with no notes yet: what to do, where it is done.
    if (!song.instruments.some((t) => t.notes.length) && song.instruments.length && !ed.drum && !this.drag) {
      ctx.font = FONT.replace('10px', '13px')
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = C.muted
      ctx.fillText(ed.tool === 'pencil' ? 'Click to place a note, drag to make it longer' : 'Pick the pencil to place notes', GUTTER + (W - GUTTER) / 2, RULER + (lanesTop - RULER) / 2)
    }
    ctx.restore()

    // --- The drums' rows: one per drum, its hits as squares on the steps.
    if (lanes.length) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(GUTTER, lanesTop, W - GUTTER, H - lanesTop)
      ctx.clip()
      ctx.fillStyle = C.panel
      ctx.fillRect(GUTTER, lanesTop, W, H - lanesTop)
      if (sel) {
        ctx.fillStyle = withAlpha(C.accent, 0.06)
        ctx.fillRect(X(sel.from), lanesTop, (sel.to - sel.from) * SW, H - lanesTop)
      }
      lanes.forEach((part, k) => {
        const y = lanesTop + k * LANE
        const front = part === ed.selected
        if (front) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.035)'
          ctx.fillRect(GUTTER, y, W, LANE)
        }
        columns(y, LANE)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)'
        ctx.fillRect(end, y, W - end, LANE)
        ctx.fillStyle = k ? 'rgba(255, 255, 255, 0.05)' : C.line
        ctx.fillRect(GUTTER, y, W, px)
        const size = Math.max(3, Math.min(SW - 4, LANE - 12))
        const hit = (step: number) => [X(step) + (SW - size) / 2, y + (LANE - size) / 2, size, size] as const
        for (const n of song.instruments[part].notes) {
          if (n.step < first - 1 || n.step > last) continue
          const [hx, hy, hw, hh] = hit(n.step)
          block(hx, hy, hw, hh, front || inBars(n) ? instrumentColor(part) : withAlpha(instrumentColor(part), 0.45))
          if ((front && ed.selection.has(n)) || inBars(n)) ring(hx, hy, hw, hh)
        }
        if (this.hover?.lane === k && !this.drag && ed.tool === 'pencil' && !ed.noteAt(this.hover.step, null, part)) {
          const [hx, hy, hw, hh] = hit(this.hover.step)
          block(hx, hy, hw, hh, withAlpha(instrumentColor(part), 0.35))
        }
      })
      ctx.restore()
    }

    // The selection box being drawn.
    const d = this.drag
    if (d?.kind === 'box') {
      const s0 = Math.min(d.step, d.to.step)
      const s1 = Math.max(d.step, d.to.step) + 1
      let y0 = lanesTop
      let y1 = H
      if (!d.lane && d.pitch !== null && d.to.pitch !== null) {
        y0 = Y(Math.max(d.pitch, d.to.pitch))
        y1 = Y(Math.min(d.pitch, d.to.pitch)) + ROW
      } else if (d.lane) {
        const k = lanes.indexOf(ed.selected)
        y0 = lanesTop + k * LANE
        y1 = y0 + LANE
      }
      ctx.fillStyle = withAlpha(C.accent, 0.08)
      ctx.strokeStyle = withAlpha(C.accent, 0.6)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(X(s0) + 0.5, y0 + 0.5, (s1 - s0) * SW - 1, y1 - y0 - 1, 4)
      ctx.fill()
      ctx.stroke()
    }

    // --- The keys: a piano on its side, C named at each octave, the key under the pointer lit.
    ctx.fillStyle = C.panel
    ctx.fillRect(0, RULER, GUTTER, H - RULER)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, RULER, GUTTER, lanesTop - RULER)
    ctx.clip()
    ctx.font = FONT
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    const hovered = this.hover?.lane === null && !ed.drum ? this.hover.pitch : null
    const lit = withAlpha(instrumentColor(ed.selected), 0.55)
    for (let p = bottom; p <= top; p++) {
      const y = Y(p)
      if (isBlack(p)) continue
      if (p === hovered) {
        ctx.fillStyle = lit
        ctx.fillRect(0, y, GUTTER, ROW)
      }
      // Between two white keys (B and C, E and F): a line, as on a piano.
      if (p % 12 === 0 || p % 12 === 5) {
        ctx.fillStyle = p % 12 === 0 ? C.line : 'rgba(255, 255, 255, 0.04)'
        ctx.fillRect(0, Math.round(y + ROW) - px, GUTTER, px)
      }
    }
    for (let p = bottom; p <= top; p++) {
      if (!isBlack(p)) continue
      block(-3, Y(p) + 2, 39, ROW - 4, p === hovered ? lit : C.bg)
    }
    for (let p = bottom; p <= top; p++) {
      if (p % 12 !== 0 && p !== hovered) continue
      ctx.fillStyle = p === hovered ? C.text : C.muted
      ctx.fillText(noteName(p), GUTTER - 6, Y(p) + ROW / 2 + 0.5)
    }
    ctx.restore()
    // Each drum's row: its name, in its color, lit when it is the one edited.
    ctx.font = FONT
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    lanes.forEach((part, k) => {
      const y = lanesTop + k * LANE
      const front = part === ed.selected
      if (front) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.035)'
        ctx.fillRect(0, y, GUTTER, LANE)
      }
      ctx.fillStyle = k ? 'rgba(255, 255, 255, 0.05)' : C.line
      ctx.fillRect(0, y, GUTTER, px)
      ctx.fillStyle = front ? instrumentColor(part) : withAlpha(instrumentColor(part), 0.6)
      ctx.fillText(fitText(ctx, song.instruments[part].instrument, GUTTER - 16), 8, y + LANE / 2 + 0.5)
    })
    ctx.fillStyle = C.line
    ctx.fillRect(GUTTER - px, RULER, px, H - RULER)

    // --- The ruler: the bars, numbered; the end of the song; where playing starts.
    ctx.fillStyle = C.panel
    ctx.fillRect(0, 0, W, RULER)
    ctx.fillStyle = C.line
    ctx.fillRect(0, RULER - px, W, px)
    ctx.save()
    ctx.beginPath()
    ctx.rect(GUTTER, 0, W - GUTTER, RULER)
    ctx.clip()
    if (sel) block(X(sel.from) + 2, 4, (sel.to - sel.from) * SW - 4, RULER - 8, withAlpha(C.accent, 0.14))
    ctx.font = FONT
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    for (let s = Math.floor(first / bar) * bar; s <= last; s += bar) {
      const inSel = !!sel && s >= sel.from && s < sel.to
      ctx.fillStyle = inSel ? C.text : s < steps ? C.muted : withAlpha(C.muted, 0.4)
      ctx.fillText(String(s / bar + 1), X(s) + 7, RULER / 2 - 2)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.13)'
      ctx.fillRect(Math.round(X(s)), RULER - 6, px, 6)
    }
    // The end of the song, where it loops: a short bar.
    ctx.fillStyle = C.muted
    ctx.fillRect(Math.round(X(steps)) - px, 6, 1.5, RULER - 6)
    // + and −, at the right of its bar (of the bars selected): a bar added after it, the bars taken out.
    const buttonTop = Math.round((RULER - BAR_BUTTON) / 2)
    const buttonsEnd = this.barButtonsEnd()
    if (buttonsEnd !== null) for (const [kind, at] of [['add', PLUS_AT], ['remove', MINUS_AT]] as const) {
      const bx = Math.round(buttonsEnd) - at
      block(bx, buttonTop, BAR_BUTTON, BAR_BUTTON, withAlpha(C.text, this.barButton === kind ? 0.2 : 0.08))
      ctx.fillStyle = C.text
      const m = bx + BAR_BUTTON / 2
      ctx.fillRect(m - 4, buttonTop + BAR_BUTTON / 2 - 0.75, 8, 1.5)
      if (kind === 'add') ctx.fillRect(m - 0.75, buttonTop + BAR_BUTTON / 2 - 4, 1.5, 8)
    }
    ctx.restore()
    // Where playing starts: a small marker on the ruler's edge, over the gutter's corner too.
    ctx.save()
    ctx.beginPath()
    ctx.rect(GUTTER - 6, 0, W - GUTTER + 6, RULER)
    ctx.clip()
    const sx = Math.round(X(ed.start))
    ctx.fillStyle = C.text
    ctx.beginPath()
    ctx.moveTo(sx - 5, RULER - 8)
    ctx.lineTo(sx + 5, RULER - 8)
    ctx.lineTo(sx, RULER - 2)
    ctx.closePath()
    ctx.fill()
    ctx.restore()

    // --- The playhead.
    const at = this.player.position()
    if (at !== null) {
      const x = X(at)
      if (x >= GUTTER) {
        ctx.fillStyle = C.text
        ctx.fillRect(Math.round(x), RULER - 8, 1.5, H - RULER + 8)
      }
    }
  }
}

/** `text`, cut short with an ellipsis to fit `width` pixels in the context's font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text
  let n = text.length
  while (n > 1 && ctx.measureText(text.slice(0, n) + '…').width > width) n--
  return text.slice(0, n) + '…'
}

/** A #rrggbb color with an alpha. */
function withAlpha(hex: string, a: number) {
  const n = parseInt(hex.slice(1, 7), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}
