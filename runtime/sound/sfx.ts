// Sound effects: a sound drawn on a grid, time from left to right (a column at a time, as long as
// its tempo says) and pitch from bottom to top (24 rows), with a volume per column. Each color of
// the drawing is a sample: an instrument, one of those the songs play (sound.ts), at most one
// pixel of each per column. sounds/<name>.json is the drawing, never a recording, so it stays
// editable.
//
// The engine plays the samples as the drawing says, and nothing else:
//
// - Neighbouring pixels of one color are one note: it slides from each to the next. An empty
//   column between them starts a new note.
// - A sample that lasts (a stream, a voice, a flute) sounds as long as it is drawn. One that dies
//   out by itself (a bell, a knock) rings to its end, as when it is struck.
// - A column's volume is the volume of all that sounds there, what still rings included; past the
//   last one set, it stays. At 0 it is silent: how to cut a ring short.
//
// What comes out is as the music: mono, 16 kHz, 16-bit. Each time it is made it varies a hair (its
// pitch, where a texture such as water is picked up), so that repeats are not identical.

import { GAUSS, RATE, quantize, seamless, type Instrument } from './sound'
import { fromTexture } from './textures'

/** The most columns a drawing can have: most sounds take a tenth of it. */
export const MAX_COLUMNS = 240
export const ROWS = 24
/** The loudest a column can be; 1 is almost 40 dB under it, and 0 is silent. */
export const LOUDEST = 23

/** Columns a second. */
export const MIN_TEMPO = 4
export const MAX_TEMPO = 120
export const DEFAULT_TEMPO = 30

export const ECHOES = ['off', 'a-little', 'some', 'lots', 'huge'] as const
export type Echo = (typeof ECHOES)[number]

/** What one instrument plays in a sound: each column's row (0 is the lowest), null where it has no
 *  pixel. Up to its last pixel, no further. */
export interface SoundPart {
  instrument: string
  pitch: (number | null)[]
}

export interface Sound {
  /** Columns a second. */
  tempo: number
  echo: Echo
  /** How loud the whole sound is, 0 (40 dB under the loudest) to LOUDEST: the columns' volumes
   *  only set how loud each is next to the others. */
  level: number
  /** In the order they were first drawn with. */
  instruments: SoundPart[]
  /** Each column's volume, 0 (silent) to LOUDEST, up to the last one set: it stays after. */
  volume: number[]
}

export function emptySound(): Sound {
  return { tempo: DEFAULT_TEMPO, echo: 'off', level: LOUDEST, instruments: [], volume: [] }
}

/** The rows: a pentatonic scale (no wrong note) from C2, five an octave. As a note (MIDI). */
export const rowNote = (row: number) => 36 + 12 * Math.floor(row / 5) + [0, 2, 4, 7, 9][row % 5]

/** What a sample without a note is taken for, C4: drawn there, it plays as it was recorded. */
const NO_NOTE = 60

/** The row a sample plays at as it was recorded, or the nearest: where one is tried. */
export function rowOf(note: number | null): number {
  let best = 0
  for (let r = 1; r < ROWS; r++) if (Math.abs(rowNote(r) - (note ?? NO_NOTE)) < Math.abs(rowNote(best) - (note ?? NO_NOTE))) best = r
  return best
}

/** The gain of a volume: LOUDEST is 1, 0 is 40 dB under it. */
export const volumeGain = (v: number) => 10 ** ((-40 * (LOUDEST - v)) / LOUDEST / 20)

/** A column's volume: the last one set, past it. */
export const volumeAt = (s: Sound, column: number) => (s.volume.length ? s.volume[Math.min(column, s.volume.length - 1)] : LOUDEST)

/** The last column with a pixel; -1 when nothing is drawn. */
export const lastColumn = (s: Sound) => s.instruments.reduce((last, p) => Math.max(last, p.pitch.length - 1), -1)

/** The columns in use: those with a pixel, and the ones after where a volume was set. */
export const usedColumns = (s: Sound) => Math.max(lastColumn(s) + 1, s.volume.length)

/** Seconds the drawing takes, to its last pixel. */
export const drawnSeconds = (s: Sound) => (lastColumn(s) + 1) / s.tempo

// ---------------------------------------------------------------------------
// The file: sounds/<name>.json

const clampInt = (x: unknown, lo: number, hi: number, fallback: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : fallback

/** Without what says nothing: columns after an instrument's last pixel, an instrument without a
 *  pixel, volumes that go on as the one before. */
export function tidy(s: Sound): Sound {
  for (const p of s.instruments) while (p.pitch.length && p.pitch[p.pitch.length - 1] === null) p.pitch.pop()
  s.instruments = s.instruments.filter((p) => p.pitch.length)
  const v = s.volume
  while (v.length && v[v.length - 1] === (v.length > 1 ? v[v.length - 2] : LOUDEST)) v.pop()
  return s
}

/** Reads a sound file. Values out of range are brought in it. */
export function parseSound(text: string): Sound {
  const j = JSON.parse(text) as Record<string, unknown>
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not a sound')
  // A sound of before the samples: drawn with one texture.
  if ('texture' in j) return tidy(fromTexture(j))
  const s = emptySound()
  s.tempo = clampInt(j.tempo, MIN_TEMPO, MAX_TEMPO, DEFAULT_TEMPO)
  s.echo = ECHOES.includes(j.echo as Echo) ? (j.echo as Echo) : 'off'
  s.level = clampInt(j.level, 0, LOUDEST, LOUDEST)
  const given = j.instruments ?? {}
  if (typeof given !== 'object' || Array.isArray(given)) throw new Error('instruments is an object: { "bells": [12, 14, 16] }')
  for (const [instrument, rows] of Object.entries(given as object)) {
    if (!Array.isArray(rows)) throw new Error(`${instrument} is a list of rows, one for each column: [12, 14, null, 16]`)
    s.instruments.push({ instrument, pitch: rows.slice(0, MAX_COLUMNS).map((r) => (typeof r === 'number' ? clampInt(r, 0, ROWS - 1, 0) : null)) })
  }
  if (Array.isArray(j.volume)) s.volume = j.volume.slice(0, MAX_COLUMNS).map((v) => clampInt(v, 0, LOUDEST, LOUDEST))
  return tidy(s)
}

/** Only what is not the default, so that a file says what the sound is and no more. */
export function serializeSound(sound: Sound): string {
  const s = tidy(structuredClone(sound))
  const lines: string[] = []
  if (s.tempo !== DEFAULT_TEMPO) lines.push(`  "tempo": ${s.tempo}`)
  if (s.echo !== 'off') lines.push(`  "echo": "${s.echo}"`)
  if (s.level !== LOUDEST) lines.push(`  "level": ${s.level}`)
  const parts = s.instruments.map((p) => `    ${JSON.stringify(p.instrument)}: [${p.pitch.map((r) => String(r)).join(', ')}]`)
  lines.push(parts.length ? `  "instruments": {\n${parts.join(',\n')}\n  }` : '  "instruments": {}')
  if (s.volume.length) lines.push(`  "volume": [${s.volume.join(', ')}]`)
  return `{\n${lines.join(',\n')}\n}\n`
}

// ---------------------------------------------------------------------------
// Making the sound

export type Instruments = (name: string) => Instrument | undefined

/** How far a take's pitch is from the drawing's, at most, in semitones: heard as another take of
 *  the sound, never as another note. */
const DRIFT = 0.12
/** Seconds a sample that lasts takes to come in where it is picked up, and to go once its note
 *  ends; and those a volume takes to change. */
const COMES = 0.004
const GOES = 0.012
const SMOOTH = 0.004
/** Seconds the longest ring goes on. */
const LONGEST = 5
/** Samples between two readings of the pitch and the volume. */
const BLOCK = 16

/** A note: the columns it goes over, from `from`, and their rows. */
interface Run {
  instrument: Instrument
  from: number
  rows: number[]
}

function runsOf(instrument: Instrument, pitch: SoundPart['pitch']): Run[] {
  const runs: Run[] = []
  let run: Run | null = null
  pitch.forEach((row, c) => {
    if (row === null) return void (run = null)
    if (!run) runs.push((run = { instrument, from: c, rows: [] }))
    run.rows.push(row)
  })
  return runs
}

/** Adds one note to `out`. `gain` gives each column's; `column` is a column's length in samples. */
function addRun(out: Float32Array, { instrument, from, rows }: Run, column: number, gain: (column: number) => number, drift: number, random: () => number) {
  const { data, loopStart, loopEnd, held } = instrument
  if (!data.length) return
  const loops = held && loopEnd > loopStart, len = loopEnd - loopStart
  const base = (instrument.note ?? NO_NOTE) - drift
  const start = Math.round(from * column)
  // A sample that lasts goes as its note ends; one that rings, at the end of its recording.
  const end = held ? Math.round(rows.length * column) : Infinity
  const smooth = 1 - Math.exp(-BLOCK / (SMOOTH * RATE)), going = Math.exp(-1 / (GOES * RATE))
  // One without a beginning of its own (all of it repeats) is picked up anywhere.
  let pos = loops && instrument.anywhere ? loopStart + random() * len : 0
  const comes = held ? COMES * RATE : 0
  let level = gain(from), target = level, ratio = 1, left = 1
  const N = Math.min(out.length - start, Math.round(rows.length * column + LONGEST * RATE))
  for (let i = 0; i < N; i++) {
    if (i % BLOCK === 0) {
      const c = Math.floor(i / column), at = Math.min(c, rows.length - 1)
      let note = rowNote(rows[at])
      // Slides into each column from the one before, over most of it.
      if (at > 0 && at === c) {
        const was = rowNote(rows[at - 1])
        note = was + (note - was) * Math.min(1, (i - c * column) / (column * 0.85))
      }
      ratio = 2 ** ((note - base) / 12)
      target = gain(from + c)
      level += (target - level) * smooth
    }
    if (pos >= loopEnd) {
      if (!loops) break
      pos -= len * Math.ceil((pos - loopEnd + 1e-9) / len)
    }
    const j = Math.floor(pos), g = ((pos - j) * 256) | 0
    let v = 0
    if (j > 0 && j + 2 < loopEnd) v = data[j - 1] * GAUSS[g * 4] + data[j] * GAUSS[g * 4 + 1] + data[j + 1] * GAUSS[g * 4 + 2] + data[j + 2] * GAUSS[g * 4 + 3]
    else for (let k = 0; k < 4; k++) {
      let idx = j + k - 1
      if (idx >= loopEnd && loops) idx -= len
      if (idx >= 0 && idx < data.length) v += data[idx] * GAUSS[g * 4 + k]
    }
    if (i < comes) v *= i / comes
    if (i >= end) {
      left *= going
      if (left < 1e-3) break
    }
    out[start + i] += v * level * left * instrument.gain
    pos += ratio
  }
}

/**
 * The drawing as it sounds before its echo, `passes` times in a row; null when nothing is heard.
 * A sample that lasts goes on from one time round to the next, when it is drawn from the first
 * column to the last; one that rings is struck again.
 */
function play(s: Sound, instruments: Instruments, random: () => number, passes = 1): Float32Array | null {
  const length = lastColumn(s) + 1
  if (!length) return null
  const column = RATE / s.tempo
  const gain = (c: number) => {
    const v = volumeAt(s, passes > 1 ? c % length : c)
    return v ? volumeGain(v) : 0
  }
  const drift = (random() * 2 - 1) * DRIFT
  /** What lasts, over all the passes; what rings, over the first. */
  const runs = s.instruments.flatMap(({ instrument: name, pitch }) => {
    const instrument = instruments(name)
    if (!instrument) return []
    const all = instrument.held && passes > 1 ? Array.from({ length: length * passes }, (_, c) => pitch[c % length] ?? null) : pitch
    return runsOf(instrument, all)
  })
  if (!runs.length) return null
  // Room for the longest ring: a low note reads its recording slower.
  const tail = Math.max(...runs.map(({ instrument: i, from, rows }) => {
    if (i.held) return from * column + rows.length * column + GOES * 7 * RATE
    const lowest = Math.min(...rows.map(rowNote)), last = (passes - 1) * length + from
    return last * column + Math.min(LONGEST * RATE + rows.length * column, i.data.length / 2 ** ((lowest - 1 - (i.note ?? NO_NOTE)) / 12))
  }))
  const out = new Float32Array(Math.ceil(Math.max(tail, length * passes * column)))
  for (const r of runs) {
    if (passes === 1 || r.instrument.held) {
      addRun(out, r, column, gain, drift, random)
      continue
    }
    // Each time round, it is the same one: made once, and added wherever it comes.
    const ring = new Float32Array(Math.ceil((r.from + r.rows.length) * column + LONGEST * RATE))
    addRun(ring, r, column, gain, drift, random)
    const first = Math.round(r.from * column)
    for (let pass = 0; pass < passes; pass++) {
      const start = Math.round((pass * length + r.from) * column)
      for (let i = 0, n = Math.min(ring.length - first, out.length - start); i < n; i++) out[start + i] += ring[first + i]
    }
  }
  return out
}

/** The sound, as it plays: mono, at RATE, in 16-bit steps; null when nothing is heard. */
export function renderSound(s: Sound, instruments: Instruments, random = Math.random): Float32Array | null {
  const dry = play(s, instruments, random)
  return dry && finish(addEcho(dry, s.echo, random), s.level)
}

/** One pixel, as heard while it is drawn: its sample at that row, no echo. */
export function renderPixel(instrument: Instrument, row: number, volume: number, seconds = 0.12): Float32Array | null {
  const s: Sound = { ...emptySound(), tempo: 1 / seconds, instruments: [{ instrument: '', pitch: [row] }] }
  const dry = play(s, () => instrument, Math.random)
  return dry && finish(dry, volume)
}

/** The shortest a loop is: a shorter drawing goes round several times in it, so that what varies
 *  does not come round too often. */
const LOOP_SECONDS = 2
/** Seconds over which the end of a loop goes into its start. */
const CROSSING = 0.03

/**
 * The sound over and over, without a seam: played from its start, then from `start` to its end
 * again and again. What rings past the drawing's end (its samples, its echo) goes on into the
 * next time round, as in a room. A sample that lasts, drawn from the first column to the last,
 * never stops.
 */
export function renderLoop(s: Sound, instruments: Instruments, random = Math.random): { data: Float32Array; start: number } | null {
  const length = lastColumn(s) + 1
  if (!length) return null
  const round = (length * RATE) / s.tempo
  const once = play(s, instruments, random)
  if (!once) return null
  // The first rounds, until everything that rings is there; then those that repeat.
  const ringing = Math.min(LONGEST * RATE, Math.max(0, once.length - round) + (ECHO[s.echo]?.tail ?? 0) * RATE)
  const lead = Math.max(1, Math.ceil(ringing / round)), body = Math.max(1, Math.ceil((LOOP_SECONDS * RATE) / round))
  const all = addEcho(play(s, instruments, random, lead + body + 1)!, s.echo, random)
  const end = Math.round((lead + body) * round)
  const start = seamless(all, Math.round(lead * round), end, Math.round(CROSSING * RATE))
  return { data: finish(all.subarray(0, end), s.level, true), start }
}

// ---------------------------------------------------------------------------
// The echo, and the end

/** Echo: a delay (`delay` seconds, fed back by `feedback`, mixed in by `wet`), a small room
 *  (`room` loud, `roomLength` seconds long), and how long the sound goes on after it (`tail`). */
interface EchoDef {
  delay: number
  feedback: number
  wet: number
  room: number
  roomLength: number
  tail: number
}

const ECHO: Record<Echo, EchoDef | null> = {
  off: null,
  'a-little': { delay: 0.1, feedback: 0.25, wet: 0.25, room: 0.15, roomLength: 0.6, tail: 1 },
  some: { delay: 0.14, feedback: 0.38, wet: 0.45, room: 0.22, roomLength: 0.9, tail: 1.6 },
  lots: { delay: 0.2, feedback: 0.5, wet: 0.55, room: 0.3, roomLength: 1.4, tail: 2.6 },
  huge: { delay: 0.28, feedback: 0.62, wet: 0.65, room: 0.4, roomLength: 2.2, tail: 4 },
}

/** The rate the room's filter was tuned at. */
const TUNED = 44100

/** A small generated room: decaying noise, darkening as it decays, in two channels. */
function roomIR(length: number, random: () => number): Float64Array[] {
  const n = Math.ceil(length * RATE)
  return [0, 1].map(() => {
    const d = new Float64Array(n)
    let y = 0
    for (let i = 0; i < n; i++) {
      const t = i / RATE
      const k = 1 - (1 - (0.1 + 0.7 * Math.exp(-t / (length * 0.3)))) ** (TUNED / RATE)
      y += k * ((random() * 2 - 1) * Math.exp((-6.9 * t) / length) - y)
      d[i] = y
    }
    return d
  })
}

/** Samples each pass of the echo's feedback comes back late: 128 at 44.1 kHz. */
const FEEDBACK_LAG = Math.round((128 * RATE) / TUNED)

/** In place: the Fourier transform of (re, im), whose length is a power of 2, or its inverse
 *  (not divided by the length). */
function fft(re: Float64Array, im: Float64Array, inverse: boolean) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, angle = ((inverse ? 2 : -2) * Math.PI) / size
    const wr = Math.cos(angle), wi = Math.sin(angle)
    for (let start = 0; start < n; start += size) {
      let cr = 1, ci = 0
      for (let k = 0; k < half; k++) {
        const i = start + k, j = i + half
        const tr = re[j] * cr - im[j] * ci, ti = re[j] * ci + im[j] * cr
        re[j] = re[i] - tr
        im[j] = im[i] - ti
        re[i] += tr
        im[i] += ti
        const c = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = c
      }
    }
  }
}

/** x convolved with h, its first `n` samples: through the Fourier transform, the two real
 *  signals in one complex one (x real, h imaginary). */
function convolve(x: Float32Array, h: Float64Array, n: number): Float64Array {
  let size = 1
  while (size < x.length + h.length - 1) size <<= 1
  const re = new Float64Array(size), im = new Float64Array(size)
  re.set(x)
  im.set(h)
  fft(re, im, false)
  // X and H from the transform of x + ih, then X·H, back.
  const pr = new Float64Array(size), pi = new Float64Array(size)
  for (let k = 0; k < size; k++) {
    const m = (size - k) & (size - 1)
    const xr = (re[k] + re[m]) / 2, xi = (im[k] - im[m]) / 2
    const hr = (im[k] + im[m]) / 2, hi = (re[m] - re[k]) / 2
    pr[k] = xr * hr - xi * hi
    pi[k] = xr * hi + xi * hr
  }
  fft(pr, pi, true)
  const out = new Float64Array(n)
  for (let i = 0; i < n && i < size; i++) out[i] = pr[i] / size
  return out
}

/**
 * The echo: the sound, plus a delay with feedback darkened by a low-pass at each pass, plus a
 * small room. It is what Web Audio made of the same graph (a DelayNode, a BiquadFilterNode, a
 * ConvolverNode normalizing its room, mixed to one channel), in plain code: it works the same
 * everywhere, in a game, and in tests.
 */
function addEcho(dry: Float32Array, echo: Echo, random: () => number): Float32Array {
  const e = ECHO[echo]
  if (!e) return dry
  const n = dry.length + Math.ceil(e.tail * RATE)
  const out = new Float64Array(n)
  // The delay: the sound comes out `delay` samples later through the low-pass, and goes back
  // in. Web Audio, where the echo was tuned, makes each pass back one block of 128 samples
  // later (how it runs a loop in its graph): 2.9 ms at the 44.1 kHz it was tuned at, kept.
  const delay = Math.round(e.delay * RATE), lag = FEEDBACK_LAG
  const back = new Float64Array(n)
  // A biquad low-pass at 3500 Hz (Web Audio's, its q at 1 dB).
  const w0 = (2 * Math.PI * 3500) / RATE, alpha = Math.sin(w0) / (2 * 10 ** (1 / 20))
  const a0 = 1 + alpha, b0 = (1 - Math.cos(w0)) / 2 / a0, b1 = (1 - Math.cos(w0)) / a0, b2 = b0
  const a1 = (-2 * Math.cos(w0)) / a0, a2 = (1 - alpha) / a0
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < n; i++) {
    const x = (i >= delay && i - delay < dry.length ? dry[i - delay] : 0) + (i >= delay + lag ? e.feedback * back[i - delay - lag] : 0)
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    back[i] = y
    out[i] = (i < dry.length ? dry[i] : 0) + e.wet * y
  }
  // The room, scaled as a ConvolverNode normalizes it, its two channels mixed to one.
  const [left, right] = roomIR(e.roomLength, random)
  let power = 0
  for (let i = 0; i < left.length; i++) power += left[i] * left[i] + right[i] * right[i]
  power = Math.max(0.000125, Math.sqrt(power / (2 * left.length)))
  const scale = ((0.00125 / power) * (TUNED / RATE) * e.room) / 2
  const h = new Float64Array(left.length)
  for (let i = 0; i < h.length; i++) h[i] = (left[i] + right[i]) * scale
  const room = convolve(dry, h, n)
  const res = new Float32Array(n)
  for (let i = 0; i < n; i++) res[i] = out[i] + room[i]
  return res
}

/**
 * As it plays: its peak at 0.9, then lowered to its level, its silent end cut off (20 ms kept,
 * faded), in 16-bit steps. `whole`: a loop, kept to its last sample.
 */
function finish(d: Float32Array, level: number, whole = false): Float32Array {
  let peak = 0, end = d.length - 1
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]))
  const m = peak > 0 ? (0.9 * volumeGain(level)) / peak : 1
  if (whole) return d.map((v) => quantize(v * m))
  while (end > 0 && Math.abs(d[end]) <= peak * 0.001) end--
  const fade = Math.floor(0.02 * RATE), n = Math.max(1, Math.min(d.length, end + fade))
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = quantize(d[i] * m * (i > n - fade ? (n - i) / fade : 1))
  return out
}
