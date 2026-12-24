// The Sounds page's logic, without the DOM: the sound open, the tool and the sample in hand,
// strokes on its grid, its settings, and every edit, undoable. The page draws it and turns
// pointers into these calls.
//
// A game has only its own sounds (sounds/<name>.json). The presets (editor/sounds/) are
// starting points: a new sound is a copy of one, or empty.

import { Model } from '../model'
import { TextHistories, type TextChange } from '../history'
import {
  ECHOES,
  LOUDEST,
  MAX_COLUMNS,
  MAX_TEMPO,
  MIN_TEMPO,
  ROWS,
  emptySound,
  lastColumn,
  parseSound,
  serializeSound,
  tidy,
  volumeAt,
  type Sound,
  type SoundPart,
} from '../../../runtime/sound/sfx'

/** Pencil places pixels of the sample in hand, eraser removes pixels. */
export type SoundTool = 'pencil' | 'eraser'

/** The settings, which apply to the whole sound. */
export type Setting = 'tempo' | 'echo' | 'level'

/** What a sound made up is made of: a tone, or a hit. */
const TONES = ['soft', 'retro', 'buzz', 'voice', 'sparkle', 'noise', 'wind', 'creak']
const HITS = ['pluck', 'glass', 'metal', 'wood', 'twang', 'water', 'slime', 'bird']

/** A sound made up: a slide, a few notes going up or down, sometimes with a second sample under them. */
export function randomSound(random = Math.random): Sound {
  const R = (n: number) => Math.floor(random() * n)
  const s = emptySound()
  s.tempo = [20, 30, 30, 45, 60][R(5)]
  if (random() < 0.4) s.echo = ECHOES[1 + R(3)]
  const up = random() < 0.5 ? 1 : -1, start = up > 0 ? 3 + R(10) : 10 + R(14), step = 1 + R(2)
  const row = (r: number) => Math.max(0, Math.min(ROWS - 1, r))
  const pitch: (number | null)[] = []
  if (random() < 0.5) for (let i = 0, n = 4 + R(9); i < n; i++) pitch.push(row(start + up * i * step))
  else for (let i = 0, n = 2 + R(3); i < n; i++) pitch.push(row(start + up * i * (step + 1)), null)
  const notes = pitch.includes(null)
  const main = notes ? HITS[R(HITS.length)] : TONES[R(TONES.length)], under = ['boom', 'click', 'rustle'][R(3)]
  s.instruments.push({ instrument: main, pitch })
  if (random() < 0.35) s.instruments.push({ instrument: under, pitch: [R(10), R(8)] })
  // It dies out over its second half.
  const n = pitch.length, half = Math.ceil(n / 2)
  if (!notes) s.volume = Array.from({ length: n }, (_, c) => (c < half ? LOUDEST : Math.max(3, Math.round(LOUDEST - ((c - half + 1) * 18) / (n - half)))))
  return tidy(s)
}

/**
 * Another sound close to this one: a little higher or lower, slower or faster, each of its lines
 * tilted a little. Its samples and its shape stay, so that rolling again and again looks around
 * the sound one has rather than starting over.
 */
export function vary(sound: Sound, random = Math.random): Sound {
  if (lastColumn(sound) < 0) return randomSound(random)
  const s = structuredClone(sound)
  const rows = s.instruments.flatMap((p) => p.pitch.filter((r) => r !== null))
  const low = Math.min(...rows), high = Math.max(...rows)
  const shift = Math.max(-low, Math.min(ROWS - 1 - high, Math.round((random() * 2 - 1) * 3)))
  s.tempo = Math.max(MIN_TEMPO, Math.min(MAX_TEMPO, Math.round(s.tempo * 2 ** ((random() * 2 - 1) * 0.45))))
  for (const p of s.instruments) {
    const tilt = (random() * 2 - 1) * 2.5, middle = (p.pitch.length - 1) / 2
    p.pitch = p.pitch.map((r, c) => (r === null ? null : Math.max(0, Math.min(ROWS - 1, r + shift + (middle ? Math.round((tilt * (c - middle)) / middle) : 0)))))
  }
  // Always another one, however small the dice's numbers.
  if (serializeSound(s) === serializeSound(sound)) s.tempo += s.tempo < MAX_TEMPO ? 1 : -1
  return s
}

export class SoundEditor extends Model {
  /** The sound open, and its name (sounds/<name>.json). */
  sound: Sound | null = null
  name: string | null = null
  tool: SoundTool = 'pencil'
  /** The sample the pencil draws with. */
  instrument = 'soft'
  /** The sound changed: to save it. */
  onEdit: (name: string) => void = () => {}
  /** A pixel was placed, or its volume set: to hear it. */
  onPlace: (instrument: string, row: number, volume: number) => void = () => {}
  private readonly histories = new TextHistories()
  /** The sound before the change in progress (a stroke is one change). */
  private before: string | null = null
  /** The stroke in progress: what it does, and the last cell it went through. */
  private stroke: { does: 'draw' | 'erase' | 'volume'; col: number; row: number } | null = null

  open(name: string | null, sound: Sound | null) {
    this.name = name
    this.sound = sound
    this.before = null
    this.stroke = null
    // The sample in hand is one of the sound's, to go on with it.
    const parts = sound?.instruments ?? []
    if (parts.length && !parts.some((p) => p.instrument === this.instrument)) this.instrument = parts[0].instrument
    this.emit()
  }

  /** Takes a sample in hand, to draw with it. */
  pick(instrument: string) {
    this.instrument = instrument
    if (this.tool !== 'pencil') this.tool = 'pencil'
    this.emit()
  }

  setTool(tool: SoundTool) {
    this.tool = tool
    this.emit()
  }

  // --- Changes --------------------------------------------------------------

  private begin() {
    if (this.sound && this.before === null) this.before = serializeSound(this.sound)
  }

  /** Ends a change: one step of undo, saved, if the sound changed. */
  private end() {
    const before = this.before
    this.before = null
    if (!this.sound || !this.name || before === null) return this.emit()
    tidy(this.sound)
    const after = serializeSound(this.sound)
    if (after !== before) {
      this.histories.push(this.name, before, after)
      this.onEdit(this.name)
    }
    this.emit()
  }

  private edit(fn: (s: Sound) => void) {
    if (!this.sound) return
    this.begin()
    fn(this.sound)
    this.end()
  }

  undo() {
    if (this.name) this.travel(this.histories.undo(this.name), 'before')
  }

  redo() {
    if (this.name) this.travel(this.histories.redo(this.name), 'after')
  }

  private travel(change: TextChange | null, side: 'before' | 'after') {
    if (!change || !this.sound || !this.name) return
    Object.assign(this.sound, parseSound(change[side]))
    this.onEdit(this.name)
    this.emit()
  }

  forget(name: string) {
    this.histories.forget(name)
  }

  /** A stroke is going on: the sound must not change under it. */
  get busy() {
    return this.before !== null
  }

  /** A sound changed on disk: `sound` (the very one the page keeps for `name`) becomes
   * `next`, as one step of undo (undoing brings the editor's version back, and saves it). */
  reloaded(name: string, sound: Sound, next: Sound) {
    const before = serializeSound(sound)
    const after = serializeSound(next)
    if (before === after) return
    this.histories.push(name, before, after)
    Object.assign(sound, next)
    this.emit()
  }

  renamed(from: string, to: string) {
    this.histories.renamed(from, to)
    if (this.name === from) this.name = to
  }

  // --- Strokes --------------------------------------------------------------

  /**
   * A pointer goes down on a cell (row 0 at the bottom). With the pencil, on a pixel of the sample
   * in hand (or with `erase`, the right button) the stroke erases.
   */
  down(col: number, row: number, erase = false) {
    if (!this.sound) return
    this.start(erase || this.tool === 'eraser' || this.part()?.pitch[col] === row ? 'erase' : 'draw', col, row)
  }

  /** A pointer goes down on the volumes, whatever the tool: the column's goes to `volume`. */
  downVolume(col: number, volume: number) {
    if (this.sound) this.start('volume', col, volume)
  }

  private start(does: 'draw' | 'erase' | 'volume', col: number, row: number) {
    this.begin()
    this.stroke = { does, col, row }
    this.apply(col, row)
    this.emit()
  }

  /** The pointer moves to a cell (or, on the volumes, to a column and a volume): a line from the
   *  last one to it, a pixel a column; erasing takes every cell on the way. */
  move(col: number, row: number) {
    const st = this.stroke
    if (!st || (col === st.col && row === st.row)) return
    const across = Math.abs(col - st.col)
    const n = st.does === 'erase' ? Math.max(across, Math.abs(row - st.row)) : across
    if (!n) this.apply(col, row)
    else for (let k = 1; k <= n; k++) this.apply(Math.round(st.col + ((col - st.col) * k) / n), Math.round(st.row + ((row - st.row) * k) / n))
    st.col = col
    st.row = row
    this.emit()
  }

  up() {
    if (!this.stroke) return
    this.stroke = null
    this.end()
  }

  /** What the sample in hand plays in the sound; `make`: added to it if it plays nothing yet. */
  private part(make = false): SoundPart | undefined {
    const s = this.sound!
    let part = s.instruments.find((p) => p.instrument === this.instrument)
    if (!part && make) s.instruments.push((part = { instrument: this.instrument, pitch: [] }))
    return part
  }

  private apply(col: number, row: number) {
    const s = this.sound!, st = this.stroke!
    col = Math.max(0, Math.min(MAX_COLUMNS - 1, col))
    row = Math.max(0, Math.min(ROWS - 1, row))
    if (st.does === 'volume') {
      if (volumeAt(s, col) === row) return
      this.fillVolume(Math.max(col, lastColumn(s)))
      s.volume[col] = row
      const heard = s.instruments.find((p) => p.pitch[col] != null)
      if (heard) this.onPlace(heard.instrument, heard.pitch[col]!, row)
      return
    }
    const mine = st.does === 'draw' ? this.part(true)! : null
    if (mine?.pitch[col] === row) return
    // One pixel a cell: what another sample has there goes.
    for (const p of s.instruments) if (p.pitch[col] === row) p.pitch[col] = null
    if (!mine) return
    while (mine.pitch.length < col) mine.pitch.push(null)
    mine.pitch[col] = row
    // Past the volumes set, a pixel is loud, not as quiet as where the sound had died out.
    if (s.volume.length && col >= s.volume.length && volumeAt(s, col) < LOUDEST) {
      this.fillVolume(col)
      s.volume[col] = LOUDEST
    }
    this.onPlace(this.instrument, row, volumeAt(s, col))
  }

  /** Writes each column's volume, as it is, up to `col`: one can then change alone. */
  private fillVolume(col: number) {
    const { volume } = this.sound!
    const last = volumeAt(this.sound!, col)
    while (volume.length <= col) volume.push(last)
  }

  // --- The whole sound ------------------------------------------------------

  set<K extends Setting>(key: K, value: Sound[K]) {
    if (this.sound?.[key] === value) return
    this.edit((s) => (s[key] = value))
  }

  /** Takes the pixels away, keeping the settings. */
  clear() {
    this.edit((s) => {
      s.instruments = []
      s.volume = []
    })
  }

  /** Replaces the sound with another (a variation). */
  replace(next: Sound) {
    this.edit((s) => Object.assign(s, structuredClone(next)))
  }
}
