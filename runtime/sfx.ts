// Sound effects: a sound drawn on a grid of 24 columns (time) by 24 rows (pitch), at most one
// pixel per column, with a volume per column, and a few settings for the whole sound. The
// engine makes the sound from that drawing: sounds/<name>.json is the drawing, never a
// recording, so it stays editable.
//
// Unlike instruments (sound.ts), effects are synthesized: a jump, a coin or an explosion is a
// shape drawn in time, not a note played. What comes out is the same as the music's, though:
// mono, 16 kHz, 16-bit. It is made at 44.1 kHz (the textures' partials and filters were tuned
// there), then brought down.
//
// A render varies slightly every time (a struck texture's pitch, noise, crackles), on purpose:
// repeats of a sound are not identical.

import { RATE, quantize, resample } from './sound'

export const COLUMNS = 24
export const ROWS = 24
/** The loudest a column can be; 0 is 40 dB under it. */
export const LOUDEST = 23

/**
 * The sound source of the whole sound, one per sound. Held ones join neighbouring pixels into
 * one line; struck ones make each pixel a hit. Each covers ground the others do not: tones
 * (soft, retro, buzz, voice), strings and bells (pluck, twang, glass, metal), knocks and wet
 * hits (wood, click, water, slime), small living or magic things (bird, sparkle, stream,
 * creak), and air and debris (noise, wind, fire, rustle). The order is the editor's, four a row.
 */
export const TEXTURES = [
  'soft', 'retro', 'buzz', 'voice',
  'pluck', 'twang', 'glass', 'metal',
  'wood', 'click', 'water', 'slime',
  'bird', 'sparkle', 'stream', 'creak',
  'noise', 'wind', 'fire', 'rustle',
] as const
/** How long a column lasts. */
export const SPEEDS = ['blink', 'fast', 'mid', 'slow'] as const
export const GRITS = ['clean', 'warm', 'crunchy'] as const
export const ECHOES = ['off', 'a-little', 'some', 'lots', 'huge'] as const
/** Struck textures ring shorter or longer; held ones are cut shorter (dry) or get a tail. */
export const RINGS = ['very-dry', 'dry', 'normal', 'ringing', 'very-ringing'] as const

export type Texture = (typeof TEXTURES)[number]
export type Speed = (typeof SPEEDS)[number]
export type Grit = (typeof GRITS)[number]
export type Echo = (typeof ECHOES)[number]
export type Ring = (typeof RINGS)[number]

export interface Sound {
  texture: Texture
  speed: Speed
  grit: Grit
  /** Pitch slides between neighbouring pixels. */
  glide: boolean
  echo: Echo
  ring: Ring
  /** Each column's row (0: the lowest), null where it is empty: COLUMNS of them. */
  pitch: (number | null)[]
  /** Each column's volume, 0 to LOUDEST: COLUMNS of them, kept for empty columns too. */
  volume: number[]
  /**
   * The whole sound's volume, 0 to LOUDEST, on the columns' scale. The columns only set how
   * loud each is next to the others (the sound is always brought to its peak), so this is
   * what makes a sound quiet.
   */
  level: number
}

/** Seconds per column. */
export const SPEED_SECONDS: Record<Speed, number> = { blink: 1 / 60, fast: 1 / 30, mid: 1 / 20, slow: 1 / 12 }

const HELD = new Set<Texture>(['soft', 'retro', 'noise', 'buzz', 'voice', 'sparkle', 'stream', 'creak', 'wind', 'fire', 'rustle'])

/** A held texture joins neighbouring pixels into one line. */
export const isHeld = (t: Texture) => HELD.has(t)

export function emptySound(): Sound {
  return {
    texture: 'soft',
    speed: 'fast',
    grit: 'clean',
    glide: false,
    echo: 'off',
    ring: 'normal',
    pitch: Array(COLUMNS).fill(null),
    volume: Array(COLUMNS).fill(LOUDEST),
    level: LOUDEST,
  }
}

/** A row's frequency: C-major pentatonic, 5 rows an octave, row 0 = C2 (65 Hz) up to G6. */
export const rowFrequency = (r: number) => 440 * 2 ** ((36 + 12 * Math.floor(r / 5) + [0, 2, 4, 7, 9][r % 5] - 69) / 12)

/** A volume's gain: linear in dB, from 0 dB down to −40 dB. */
export const volumeGain = (v: number) => 10 ** ((-40 * (LOUDEST - v)) / LOUDEST / 20)

/** The last column with a pixel, or -1. */
export function lastColumn(s: Sound): number {
  for (let i = COLUMNS - 1; i >= 0; i--) if (s.pitch[i] !== null) return i
  return -1
}

/** How long the drawing lasts, in seconds (the ring and echo after it not counted). */
export const drawnSeconds = (s: Sound) => (lastColumn(s) + 1) * SPEED_SECONDS[s.speed]

// ---------------------------------------------------------------------------
// The file: sounds/<name>.json

const clampInt = (x: unknown, lo: number, hi: number, fallback: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : fallback

function oneOf<T extends string>(list: readonly T[], x: unknown, fallback: T): T {
  return list.includes(x as T) ? (x as T) : fallback
}

export function parseSound(text: string): Sound {
  const j = JSON.parse(text) as Record<string, unknown>
  if (!j || typeof j !== 'object') throw new Error('not a sound')
  const s = emptySound()
  s.texture = oneOf(TEXTURES, j.texture, s.texture)
  s.speed = oneOf(SPEEDS, j.speed, s.speed)
  s.grit = oneOf(GRITS, j.grit, s.grit)
  s.glide = j.glide === true
  s.echo = oneOf(ECHOES, j.echo, s.echo)
  s.ring = oneOf(RINGS, j.ring, s.ring)
  const pitch = Array.isArray(j.pitch) ? j.pitch : []
  const volume = Array.isArray(j.volume) ? j.volume : []
  for (let i = 0; i < COLUMNS; i++) {
    s.pitch[i] = pitch[i] === null || pitch[i] === undefined ? null : clampInt(pitch[i], 0, ROWS - 1, 0)
    s.volume[i] = clampInt(volume[i], 0, LOUDEST, LOUDEST)
  }
  s.level = clampInt(j.level, 0, LOUDEST, LOUDEST)
  return s
}

/**
 * The file: the texture, then each setting only when it is not the default, the pitch of each
 * column up to the last pixel, and the volumes only when one is not the loudest (up to the last
 * that is not). Columns after those are empty and loudest.
 */
export function serializeSound(s: Sound): string {
  const d = emptySound()
  const pitch = s.pitch.slice(0, lastColumn(s) + 1)
  let lastQuiet = -1
  s.volume.forEach((v, i) => {
    if (v !== LOUDEST) lastQuiet = i
  })
  const out: Record<string, unknown> = { texture: s.texture }
  if (s.speed !== d.speed) out.speed = s.speed
  if (s.grit !== d.grit) out.grit = s.grit
  if (s.glide) out.glide = true
  if (s.echo !== d.echo) out.echo = s.echo
  if (s.ring !== d.ring) out.ring = s.ring
  if (s.level !== d.level) out.level = s.level
  out.pitch = pitch
  if (lastQuiet >= 0) out.volume = s.volume.slice(0, lastQuiet + 1)
  // One line each for the arrays: they read as the drawing does, left to right.
  return JSON.stringify(out, null, 2).replace(/\[\s+([^\]]*?)\s+\]/g, (_, inner: string) => `[${inner.split(/,\s+/).join(', ')}]`) + '\n'
}

// ---------------------------------------------------------------------------
// Making the sound

/** Seconds over which a loop whose line goes round crosses from the drawing going on past its
 *  end into its start as made (see `held`). */
const CROSSING = 0.1

/** Rate the sound is made at, before it is brought down to RATE. */
const SR = 44100
/** A turn, in radians, as the textures were tuned with (a hair under 2π). */
const TURN = 6.283185

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

/** Grit: how hard the sound is driven into a soft clip, then a low-pass (`lowPass`, in Hz), or
 *  held over `hold` samples and cut to `bits` (a crunch). */
interface GritDef {
  drive?: number
  lowPass?: number
  hold?: number
  bits?: number
}

const GRIT: Record<Grit, GritDef> = {
  clean: {},
  warm: { drive: 1.6, lowPass: 12000 },
  crunchy: { drive: 2, hold: 4, bits: 7 },
}

/** A partial of a struck texture: its frequency (× the pixel's), its level, and how long it
 *  rings, in seconds, around 330 Hz. */
type Partial = [ratio: number, level: number, decay: number]

interface TextureDef {
  partials?: Partial[]
  /** A click of noise at the attack. */
  click?: number
  /** A filtered noise "knock" at the attack, tuned to the pitch: its cutoff (× the pitch), its
   *  filter's q, its length in seconds, and how loud it is. */
  knock?: { cutoff: number; q: number; length: number; level: number }
  /** A bubble's pitch rising after the strike (× the pitch), and in how long, in seconds. */
  chirp?: number
  chirpTime?: number
  /** A small random pitch change per hit, so repeats differ. */
  jitter?: number
}

/** The struck textures made of partials, and soft, retro and noise (held, made in `held`). */
const TEX: { [T in Texture]?: TextureDef } = {
  soft: {},
  pluck: { partials: [[1, 1, 0.45], [3.93, 0.28, 0.08], [9.2, 0.08, 0.03]], click: 0.35 },
  glass: { partials: [[1, 1, 1.3], [1.003, 0.6, 1.3], [2.32, 0.35, 0.5], [4.25, 0.2, 0.25], [6.63, 0.1, 0.12]], click: 0.12 },
  retro: {},
  noise: {},
  wood: { partials: [[1, 1, 0.09], [2.35, 0.45, 0.04], [3.9, 0.3, 0.025], [5.6, 0.15, 0.015]], knock: { cutoff: 3, q: 1.6, length: 0.004, level: 0.9 }, jitter: 0.01 },
  water: { partials: [[1, 1, 0.055], [2, 0.06, 0.02]], knock: { cutoff: 4, q: 0.8, length: 0.0015, level: 0.15 }, chirp: 1, chirpTime: 0.03, jitter: 0.06 },
  metal: { partials: [[1, 1, 1.6], [1.008, 0.5, 1.6], [2.756, 0.7, 1.1], [5.404, 0.5, 0.7], [8.933, 0.35, 0.4], [13.34, 0.2, 0.25]], knock: { cutoff: 6, q: 2, length: 0.005, level: 0.6 }, jitter: 0.003 },
  click: { partials: [[1, 0.3, 0.012], [2.9, 1, 0.008], [4.7, 0.6, 0.006], [7.1, 0.4, 0.004]], knock: { cutoff: 5, q: 1, length: 0.0015, level: 1.1 }, jitter: 0.02 },
}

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

/** Ring: struck textures ring `length` times as long; held ones sound for `gate` of each column
 *  (dry), and fade out in `release` seconds (a tail). */
const RING: Record<Ring, { length: number; gate: number; release: number }> = {
  'very-dry': { length: 0.35, gate: 0.5, release: 0.004 },
  dry: { length: 0.6, gate: 0.75, release: 0.004 },
  normal: { length: 1, gate: 1, release: 0.004 },
  ringing: { length: 1.8, gate: 1, release: 0.08 },
  'very-ringing': { length: 3.2, gate: 1, release: 0.25 },
}

/** A state-variable filter (two integrators): low-pass out, band-pass in `band`. */
function svf() {
  let state1 = 0, state2 = 0, g1 = 0, g2 = 0, g3 = 0
  return {
    band: 0,
    set(cutoff: number, q: number) {
      const g = Math.tan((Math.PI * clamp(cutoff, 20, SR * 0.45)) / SR), k = 1 / q
      g1 = 1 / (1 + g * (g + k))
      g2 = g * g1
      g3 = g * g2
    },
    low(x: number) {
      const v3 = x - state2, v1 = g1 * state1 + g2 * v3, v2 = state2 + g2 * state1 + g3 * v3
      state1 = 2 * v1 - state1
      state2 = 2 * v2 - state2
      this.band = v1
      return v2
    },
  }
}

/** How much longer a note rings for its pitch: lower notes ring longer. */
const ringScale = (frequency: number) => clamp((330 / frequency) ** 0.35, 0.5, 2.2)

/** What synthesizing a drawing works from (see `synthesize`). */
interface Drawing {
  sound: Sound
  /** Each column's row, -1 where it is empty, and its volume: the drawing, or for a loop the
   *  drawing over and over. */
  rows: number[]
  volume: number[]
  last: number
  /** A loop whose line goes on from its last column into its first. */
  wrap: boolean
  /** Samples per column. */
  column: number
  ring: (typeof RING)[Ring]
  out: Float32Array
}

// ---------------------------------------------------------------------------
// The newer textures: each its own small generator. Held ones are a Source the held line runs
// sample by sample; struck ones a Player, one voice for each run of hits. They only use cheap
// steps (a phase, a filter, a table, a turning phasor), so none takes longer to make than Metal.

/** A sine of a phase in turns (≥ 0), from a table, between its steps: cheaper than Math.sin
 *  where a sound sums many, and as clean to the ear. */
const SINE_SIZE = 4096
const SINE = Float64Array.from({ length: SINE_SIZE + 1 }, (_, i) => Math.sin((2 * Math.PI * i) / SINE_SIZE))
function sine(turns: number) {
  const x = (turns - Math.floor(turns)) * SINE_SIZE, i = x | 0
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i)
}

const white = () => Math.random() * 2 - 1

/** The highest the newer textures go: a sound plays at 16 kHz, where what is above 8 kHz is
 *  lost, or folds back down as noise when brought down to it. */
const TOP = 7000

/** A saw's correction at its jump (PolyBLEP), so that it does not alias: `t` its phase (0 to 1),
 *  `dt` its step. */
function blep(t: number, dt: number) {
  if (t < dt) {
    t /= dt
    return t + t - t * t - 1
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt
    return t * t + t + t + 1
  }
  return 0
}

/** A rising saw, from -1 to 1, without aliasing. */
const saw = (t: number, dt: number) => 2 * t - 1 - blep(t, dt)

/** How high a frequency is among the rows: 0 at the lowest, 1 at the highest. */
const height = (frequency: number) => clamp(Math.log2(frequency / 65.4) / 4.58, 0, 1)

/**
 * A held texture's sound, sample by sample, at the line's `frequency`. `amount` is the column's
 * volume (0 to 1, smoothed): besides being louder, a louder column is denser, rounder or
 * stronger, as each source says. `run()` when a run of pixels begins.
 */
interface Source {
  run?(): void
  next(frequency: number, amount: number): number
}

/** Two saws a hair apart, one a narrow pulse, through a low-pass that follows the pitch: hum,
 *  insects, buzzers, motors, zaps. */
function buzz(): Source {
  const filter = svf()
  let t1 = 0, t2 = 0, drift = 0, driftTo = 0, count = 0
  return {
    next(frequency) {
      if (!(count++ & 31)) {
        filter.set(Math.min(frequency * 7 + 500, TOP), 1.6)
        if (Math.random() < 0.05) driftTo = white()
      }
      drift += (driftTo - drift) * 0.0005
      const d1 = (frequency * (1 + 0.004 * drift)) / SR, d2 = d1 * 1.007
      t1 += d1
      if (t1 >= 1) t1 -= 1
      t2 += d2
      if (t2 >= 1) t2 -= 1
      let t3 = t2 + 0.3
      if (t3 >= 1) t3 -= 1
      return filter.low(0.6 * saw(t1, d1) + 0.45 * (saw(t2, d2) - saw(t3, d2)))
    },
  }
}

/** Vowels' first three formants, in Hz: closed and open, back and front. */
const VOWEL_U = [300, 870, 2240], VOWEL_A = [730, 1090, 2440], VOWEL_I = [270, 2290, 3010], VOWEL_AE = [660, 1720, 2410]
const FORMANT_Q = [5, 8, 10], FORMANT_GAIN = [1 / 5, 0.6 / 8, 0.3 / 10]

/**
 * A voice: glottal pulses through three formants. The volume opens the mouth (a quiet column is
 * a breathy "hu", a loud one an "ah"); the pitch sets the creature's size (formants rise with
 * it, and front vowels: a low grunt, a high squeak); low voices get rough, as a growl.
 */
function voice(): Source {
  const formants = [svf(), svf(), svf()]
  let t = 0, shimmer = 1, jitter = 1, count = 0
  return {
    next(frequency, amount) {
      if (!(count++ & 31)) {
        const front = clamp(Math.log2(frequency / 130) / 3, 0, 1), size = clamp(Math.sqrt(frequency / 150), 0.8, 2.4)
        for (let k = 0; k < 3; k++) {
          const back = VOWEL_U[k] + (VOWEL_A[k] - VOWEL_U[k]) * amount, fore = VOWEL_I[k] + (VOWEL_AE[k] - VOWEL_I[k]) * amount
          formants[k].set((back + (fore - back) * front) * size, FORMANT_Q[k])
        }
      }
      const rough = clamp((160 - frequency) / 100, 0, 1), dt = (frequency * jitter) / SR
      t += dt
      if (t >= 1) {
        t -= 1
        // Each pulse a little off in loudness and length, a lot when the voice is low.
        shimmer = 1 + white() * (0.05 + 0.45 * rough)
        jitter = 1 + white() * (0.006 + 0.04 * rough)
      }
      const x = -saw(t, dt) * shimmer * (0.3 + 0.7 * amount) + white() * (0.08 + 0.3 * (1 - amount))
      let y = 0
      for (let k = 0; k < 3; k++) {
        formants[k].low(x)
        y += formants[k].band * FORMANT_GAIN[k]
      }
      return y
    },
  }
}

/** Grains of a cloud: a few voices at once, each a phasor turning and shrinking (re, im). */
function cloud(size: number) {
  return {
    re: new Float64Array(size),
    im: new Float64Array(size),
    turnRe: new Float64Array(size),
    turnIm: new Float64Array(size),
    life: new Int32Array(size),
    /** Starts a grain in a free place, if there is one: `level`, at `frequency`, fading in
     *  `decay` seconds, starting at its peak (`click`) or at zero. */
    add(level: number, frequency: number, decay: number, click = false) {
      for (let k = 0; k < size; k++) {
        if (this.life[k] > 0) continue
        const fall = Math.exp(-1 / (decay * SR)), step = (TURN * Math.min(frequency, 16000)) / SR
        this.re[k] = click ? 0 : level
        this.im[k] = click ? level : 0
        this.turnRe[k] = fall * Math.cos(step)
        this.turnIm[k] = fall * Math.sin(step)
        this.life[k] = Math.ceil(decay * 7 * SR)
        return
      }
    },
    /** The grains' sum, one sample on. */
    next() {
      let v = 0
      for (let k = 0; k < size; k++) {
        if (this.life[k] <= 0) continue
        this.life[k]--
        const re = this.re[k], im = this.im[k]
        this.re[k] = re * this.turnRe[k] - im * this.turnIm[k]
        this.im[k] = im * this.turnRe[k] + re * this.turnIm[k]
        v += this.im[k]
      }
      return v
    },
  }
}

/** Partials of the drawn note a sparkle's grains are tuned to: octaves and fifths, always in tune. */
const SPARKLE = [1, 1.5, 2, 3, 4, 6, 8]

/** Small bells rung at random around the note (its octaves and fifths), denser when louder:
 *  magic, twinkles, shimmers, sparks of light. */
function sparkle(): Source {
  const grains = cloud(32)
  return {
    next(frequency, amount) {
      if (Math.random() < (14 + 130 * amount) / SR) {
        let f = 2 * frequency * SPARKLE[Math.floor(Math.random() * SPARKLE.length)]
        while (f > TOP) f /= 2
        const level = 0.25 + 0.75 * Math.random(), decay = 0.05 + 0.2 * Math.random()
        grains.add(level, f, decay)
        if (f * 2.76 < TOP) grains.add(level * 0.3, f * 2.76, decay / 2.5)
      }
      return grains.next()
    },
  }
}

/** Running water: a fluttering rush (its brightness the pitch) and droplets plinking over it,
 *  more of them when louder, smaller and many more up high. A run begins with a surge. Streams,
 *  rivers, fountains, pouring, a tap. */
function stream(): Source {
  const rush = svf(), drops = cloud(8), SATURATION = Math.tanh(1.5)
  let brown = 0, flutter = 1, flutterTo = 1, since = 1e9, count = 0
  return {
    run() {
      since = 0
    },
    next(frequency, amount) {
      if (!(count++ & 31)) {
        rush.set(Math.min(frequency * 2.5 * (1 + 2 * Math.exp(-since / (0.25 * SR))), TOP), 0.7)
        flutterTo = 0.5 + Math.random()
      }
      since++
      const w = white(), high = height(frequency)
      flutter += (flutterTo - flutter) * 0.004
      brown = (brown + 0.03 * w) * 0.996
      let v = 0.3 * rush.low(0.5 * w + 3 * brown) * flutter
      if (Math.random() < ((4 + 40 * amount) * 8 ** high) / SR) {
        const f = (1200 + 3800 * Math.random()) * (0.6 + 0.8 * high)
        drops.add((0.3 + 1.5 * Math.random() ** 3) / (1 + 2 * high), f, 0.0006 + 0.0025 * Math.random(), true)
      }
      v += drops.next()
      return Math.tanh(1.5 * v) / SATURATION
    },
  }
}

/** Stick and slip: irregular snaps (fewer than the pitch: a low row is a slow creak, a high one a
 *  squeal), each ringing a few wooden resonances: doors, ropes, floors, hinges, ratchets, frogs. */
function creak(): Source {
  const bodies = [[330, 14, 1], [790, 12, 0.8], [1580, 10, 0.55], [2950, 8, 0.35]].map(([f, q, gain]) => ({ filter: svf(), f, q, gain: gain / q }))
  let t = 0, next = 1, count = 0
  return {
    next(frequency, amount) {
      if (!(count++ & 127)) {
        const scale = (frequency / 400) ** 0.2
        for (const b of bodies) b.filter.set(b.f * scale, b.q)
      }
      t += frequency / 3 / SR
      let x = white() * 0.02
      if (t >= next) {
        t -= next
        // A firmer push slips more regularly.
        next = 1 + white() * (0.3 - 0.22 * amount)
        x += 0.5 + 0.5 * Math.random()
      }
      let y = 0
      for (const b of bodies) {
        b.filter.low(x)
        y += b.filter.band * b.gain
      }
      return y
    },
  }
}

/** Air through a narrow band around the pitch, gusting: a louder column is a stronger wind, its
 *  band narrower, howling. Wind, whooshes and swishes, breath, steam. */
function wind(): Source {
  const band = svf(), air = svf()
  let gust = 0, gustTo = 0, swell = 1, swellTo = 1, norm = 1, count = 0
  return {
    next(frequency, amount) {
      if (!(count++ & 63)) {
        if (Math.random() < 0.005) gustTo = white()
        if (Math.random() < 0.005) swellTo = 0.6 + 0.8 * Math.random()
        gust += (gustTo - gust) * 0.015
        swell += (swellTo - swell) * 0.015
        const q = 1.5 + 9 * amount
        band.set(frequency * 2 * (1 + 0.12 * gust), q)
        air.set(frequency * 4, 0.5)
        // A narrower band lets less through: kept as strong.
        norm = 1 / Math.sqrt(q)
      }
      const w = white()
      band.low(w)
      return (band.band * norm + 0.15 * air.low(w)) * swell
    },
  }
}

/**
 * A fire: crackles over a low, lapping roar. A crackle is a burst of a few snaps of noise, each
 * under a millisecond or two (wood splitting), now and then a bigger pop; never a ringing tone,
 * which is water. The roar flaps rather than rushes: low noise, its loudness flickering deeply,
 * with a little hiss over it. A louder column crackles more and roars louder; a higher row is a
 * smaller fire, its snaps brighter and many more (a sizzle). A run begins with a whoomph.
 * Campfires, torches, catching fire, frying, sparks.
 */
function fire(): Source {
  const roar = svf(), hiss = svf(), snap = svf(), SATURATION = Math.tanh(1.2)
  let brown = 0, flicker = 0.5, flickerTo = 0.5, since = 1e9, puff = 0, count = 0
  // The burst under way: snaps left in it, samples until the next, and the snap sounding.
  let snaps = 0, wait = 0, level = 0, fall = 0
  return {
    run() {
      since = 0
    },
    next(frequency, amount) {
      const high = height(frequency)
      if (!(count++ & 31)) {
        puff = Math.exp(-since / (0.3 * SR))
        roar.set(Math.min(frequency * 1.5 * (1 + 3 * puff), TOP), 0.8)
        hiss.set(Math.min(3500 * (0.7 + 0.6 * high), TOP), 0.7)
        if (Math.random() < 0.15) flickerTo = Math.random()
      }
      since++
      flicker += (flickerTo - flicker) * 0.002
      const w = white(), lap = 0.3 + 1.4 * flicker * flicker
      brown = (brown + 0.03 * w) * 0.996
      let v = (0.06 + 0.12 * amount) * (1 + 2 * puff) * lap * roar.low(3 * brown)
      // The hiss: what the filter's low-pass and band-pass leave (a high-pass).
      const below = hiss.low(w)
      v += 0.03 * (0.5 + high) * lap * (w - hiss.band / 0.7 - below)
      if (!snaps && Math.random() < ((3 + 25 * amount) * 4 ** high) / SR) {
        snaps = 1 + Math.floor(Math.random() ** 2 * 6)
        wait = 0
      }
      if (snaps && wait-- <= 0) {
        const big = Math.random() < 0.08
        level = (big ? 1.2 : 0.15 + 0.6 * Math.random() ** 2) / (1 + high)
        fall = Math.exp(-1 / ((big ? 0.002 : 0.0002 + 0.0008 * Math.random()) * SR))
        snap.set(Math.min((big ? 900 : 1800 + 4000 * Math.random()) * (0.7 + 0.6 * high), TOP), 1.2)
        snaps--
        wait = Math.floor((0.002 + 0.02 * Math.random() ** 2) * SR)
      }
      const x = white() * level
      level *= fall
      snap.low(x)
      v += snap.band + 0.5 * x
      return Math.tanh(1.2 * v) / SATURATION
    },
  }
}

/** Short grains of noise at random, bright or dull, denser when louder; the pitch is their
 *  color: leaves, grass, paper, cloth, gravel, sand, shakers. */
function rustle(): Source {
  const SIZE = 16, level = new Float64Array(SIZE), fall = new Float64Array(SIZE), bright = new Uint8Array(SIZE)
  const high = svf(), low = svf()
  let count = 0
  return {
    next(frequency, amount) {
      if (!(count++ & 63)) {
        high.set(Math.min(frequency * 6, TOP), 0.9)
        low.set(frequency * 2, 0.9)
      }
      if (Math.random() < (40 + 600 * amount) / SR) {
        for (let k = 0; k < SIZE; k++) {
          if (level[k] > 1e-4) continue
          const r = Math.random()
          level[k] = 0.2 + 0.8 * r * r
          fall[k] = Math.exp(-1 / ((0.002 + 0.02 * Math.random() ** 2) * SR))
          bright[k] = Math.random() < 0.5 ? 1 : 0
          break
        }
      }
      let b = 0, d = 0
      for (let k = 0; k < SIZE; k++) {
        if (level[k] <= 1e-4) continue
        if (bright[k]) b += level[k]
        else d += level[k]
        level[k] *= fall[k]
      }
      const w = white()
      high.low(w * b)
      low.low(w * d)
      return high.band + low.band
    },
  }
}

const SOURCES: { [T in Texture]?: () => Source } = { buzz, voice, sparkle, stream, creak, wind, fire, rustle }

/** A hit: a pixel of a struck sound. */
interface Hit {
  col: number
  frequency: number
  level: number
}

/** Each pixel a hit, or with glide each run of pixels one voice of several hits. */
function runsOf({ sound: s, rows, volume, last }: Drawing): Hit[][] {
  const voices: Hit[][] = []
  for (let c = 0; c <= last; c++) {
    if (rows[c] < 0) continue
    const hit = { col: c, frequency: rowFrequency(rows[c]), level: volumeGain(volume[c]) }
    if (s.glide && c > 0 && rows[c - 1] >= 0 && voices.length) voices[voices.length - 1].push(hit)
    else voices.push([hit])
  }
  return voices
}

/** A voice's frequency at its sample `j`: each hit's, slid into from the one before. */
function glideOf(hits: Hit[], column: number) {
  return (j: number) => {
    const h = Math.min(Math.floor(j / column), hits.length - 1), f = hits[h].frequency
    if (!h) return f
    const from = hits[h - 1].frequency
    return from + (f - from) * Math.min(1, (j - h * column) / (column * 0.85))
  }
}

/** A voice's level at its sample `j`, as a partial's (struck): a fast attack to each hit's level,
 *  falling by `fall` a sample after. */
function envelopeOf(hits: Hit[], column: number, fall: number) {
  const firstAttack = 1 - Math.exp(-1 / (0.0006 * SR)), nextAttack = 1 - Math.exp(-1 / (0.006 * SR))
  let env = 0
  return (j: number) => {
    const h = Math.min(Math.floor(j / column), hits.length - 1), into = j - h * column
    if (h === 0 ? into < 0.002 * SR : into < 0.015 * SR) env += (hits[h].level - env) * (h === 0 ? firstAttack : nextAttack)
    else env *= fall
    return env
  }
}

/** A struck texture played by a voice of its own rather than partials: `voice` gives one run's
 *  samples, from its start, before its envelope. `decay` (seconds) is how long it rings, as a
 *  partial's. Each is one string, one bird, one blob: a hit cuts the one before short. */
interface Player {
  decay: number
  voice(hits: Hit[], column: number, ring: number): (j: number) => number
}

/** A taut string or spring, buzzy, let go: its pitch drops into place and wobbles, its brightness
 *  closes. Bowstrings, springs, boings, rubber bands, jaw harps, a ruler on a desk. */
const twang: Player = {
  decay: 0.2,
  voice(hits, column, ring) {
    const frequency = glideOf(hits, column)
    const filter = svf(), detune = 1 + white() * 0.01
    const BEND = Math.exp(-1 / (0.012 * SR)), WOBBLE = Math.exp(-1 / (0.35 * SR)), CLOSE = Math.exp(-1 / (0.045 * ring * SR))
    let t = 0, bend = 0.5, wobble = 0.06, bright = 14
    return (j) => {
      const f = frequency(j) * detune * (1 + bend) * (1 + wobble * sine((5.5 * j) / SR)), dt = f / SR
      bend *= BEND
      wobble *= WOBBLE
      bright = 3 + (bright - 3) * CLOSE
      if (!(j & 15)) filter.set(Math.min(f * bright, TOP), 4)
      t += dt
      if (t >= 1) t -= 1
      const v = filter.low(saw(t, dt))
      return j < 0.003 * SR ? v + white() * 0.5 * (1 - j / (0.003 * SR)) : v
    }
  },
}

/** A small bird: each pixel a quick whistle sweeping down (now and then up) into the note, an
 *  octave and a half up, warbling. With glide, a run is one call following the line. */
const bird: Player = {
  decay: 0.06,
  voice(hits, column) {
    const frequency = glideOf(hits, column)
    const down = Math.random() < 0.7, sweep = 0.25 + 0.35 * Math.random(), SWEEP = Math.exp(-1 / (0.03 * SR)), ONSET = 0.004 * SR
    let phase = 0, swept = 1, hit = 0
    return (j) => {
      const h = Math.floor(j / column)
      if (h !== hit && h < hits.length) {
        hit = h
        swept = 0.4
      }
      const s = sweep * swept
      const f = frequency(j) * 3 * (down ? 1 + s : 1 - 0.5 * s) * (1 + 0.012 * sine((24 * j) / SR))
      phase += f / SR
      if (phase > 1) phase -= 1
      swept *= SWEEP
      // A whistle starts softly, not with a click.
      const v = f * 2 < TOP ? sine(phase) + 0.1 * sine(2 * phase) : sine(phase)
      return j < ONSET ? (v * j) / ONSET : v
    }
  },
}

/** Something wet: a squelch of noise through a resonance sweeping up (now and then down) from
 *  the pitch, a soft low thump, and a few bubbles popping. Slime, mud, squishes, eating, suction. */
const slime: Player = {
  decay: 0.06,
  voice(hits, column, ring) {
    const frequency = glideOf(hits, column)
    const filter = svf(), up = Math.random() < 0.75, SWEEP = 1 - Math.exp(-1 / (0.036 * ring * SR))
    const THUMP = Math.exp(-1 / (0.02 * SR)), BUBBLE = Math.exp(-1 / (0.008 * SR))
    const bubbles = Array.from({ length: 2 + Math.floor(Math.random() * 3) }, () => ({
      at: Math.floor(Math.random() * 0.09 * ring * SR),
      f: hits[0].frequency * (2 + 2 * Math.random()),
      phase: 0,
      level: 0.4,
      rise: 1,
    }))
    let sweep = 0, hit = 0, brown = 0, thump = 1, thumpPhase = 0
    return (j) => {
      const h = Math.floor(j / column)
      if (h !== hit && h < hits.length) {
        hit = h
        sweep = 0
      }
      sweep += (1 - sweep) * SWEEP
      const f = frequency(j)
      if (!(j & 31)) filter.set(f * 2 * (up ? 0.5 + 1.5 * sweep : 2 - 1.5 * sweep), 5)
      const w = white()
      brown = (brown + 0.1 * w) * 0.98
      filter.low(0.3 * w + brown)
      let v = filter.band * 0.5
      if (thump > 1e-3) {
        v += 0.6 * thump * sine(thumpPhase)
        thumpPhase += (f * 0.5 * (1 + 2 * thump)) / SR
        thump *= THUMP
      }
      for (const b of bubbles) {
        if (j < b.at || b.level < 1e-3) continue
        v += b.level * sine(b.phase)
        b.phase += (b.f * (2 - b.rise)) / SR
        b.rise *= BUBBLE
        b.level *= BUBBLE
      }
      return v
    }
  },
}

const PLAYERS: { [T in Texture]?: Player } = { twang, bird, slime }

/** A struck texture with a Player: each run of hits its voice, cut short by the next one. */
function played(drawing: Drawing, player: Player) {
  const { out, column, ring } = drawing, N = out.length, runs = runsOf(drawing), fade = Math.floor(0.004 * SR)
  runs.forEach((hits, n) => {
    const start = Math.floor(hits[0].col * column)
    const cut = n + 1 < runs.length ? Math.floor(runs[n + 1][0].col * column) - start : Infinity
    const len = Math.min(N - start, cut + fade)
    const envelope = envelopeOf(hits, column, Math.exp(-1 / (player.decay * ringScale(hits[0].frequency) * ring.length * SR)))
    const voice = player.voice(hits, column, ring.length), attacks = (hits.length - 1) * column + 0.015 * SR
    for (let j = 0; j < len; j++) {
      // Past its last attack, a voice ends once it is silent.
      const e = envelope(j)
      if (j > attacks && e < 1e-3) break
      out[start + j] += voice(j) * (j > cut ? e * (1 - (j - cut) / fade) : e)
    }
  })
}

/**
 * The sound before echo, at 44.1 kHz, mono, its peak at 0.9 and its grit applied; null when
 * nothing is drawn. Plain code, without Web Audio.
 */
export function synthesize(s: Sound): Float32Array | null {
  return make(s, 1, false)
}

/** The sound before echo (see `synthesize`): the drawing played `passes` times in a row, as one
 *  drawing. A `loop` goes on from its end into its start (see `renderLoop`). */
function make(s: Sound, passes: number, loop: boolean): Float32Array | null {
  const length = lastColumn(s) + 1
  if (!length) return null
  const tex = TEX[s.texture] ?? {}, player = PLAYERS[s.texture]
  const seconds = SPEED_SECONDS[s.speed], column = seconds * SR
  const ring = RING[s.ring]
  const rows: number[] = [], volume: number[] = []
  for (let p = 0; p < passes; p++) {
    for (let c = 0; c < length; c++) {
      rows.push(s.pitch[c] ?? -1)
      volume.push(s.volume[c])
    }
  }
  const last = rows.length - 1, wrap = loop && rows[0] >= 0 && rows[last] >= 0
  const partials = tex.partials ?? []
  const longest = player ? player.decay : Math.max(0, ...partials.map((p) => p[2]))
  let tail = 0.05 + ring.release * 7
  if (!isHeld(s.texture)) {
    let lowest = 1e9
    rows.forEach((r) => {
      if (r >= 0) lowest = Math.min(lowest, rowFrequency(r))
    })
    tail = Math.min(5, longest * ringScale(lowest) * ring.length * 5)
  }
  if (wrap) tail = Math.max(tail, CROSSING + 0.01)
  const out = new Float32Array(Math.ceil(((last + 1) * seconds + tail) * SR))
  const drawing: Drawing = { sound: s, rows, volume, last, column, ring, wrap, out }
  if (isHeld(s.texture)) {
    const tune = held(drawing, 1)
    if (tune !== 1) {
      out.fill(0)
      held(drawing, tune)
    }
  }
  else if (player) played(drawing, player)
  else struck(drawing, tex, partials, longest)
  let peak = 0
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]))
  if (peak > 0) {
    const m = 0.9 / peak
    for (let i = 0; i < out.length; i++) out[i] *= m
  }
  // 5 ms of fade at the very end.
  const fade = Math.min(out.length, Math.floor(0.005 * SR))
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade
  addGrit(out, GRIT[s.grit])
  return out
}

/**
 * A held texture: one voice through the whole drawing, neighbouring pixels joined in one line,
 * its level following each column's volume. Soft, retro and noise are made here; the others by
 * their Source.
 *
 * In a loop whose line goes on from its end into its start (`wrap`), the start does not begin
 * a line (no hit, no puff), and the line goes on past the end into the drawing's start again,
 * for CROSSING: laid back over the start, it fades out as the start as made fades in. Both are
 * the same columns, so the loop goes round at the same level, though a fresh start differs
 * from one with something before it (a filter, a rumble, two saws beating). They cross at equal
 * power, being unalike; soft and retro are one steady wave there, crossed in step: their pitch
 * is moved by `tune` (a hair) so that the loop holds a whole number of their turns. Made with
 * 1, this returns the `tune` that does, or 1 if none is needed.
 */
function held({ sound: s, rows, volume, last, column, ring, wrap, out }: Drawing, tune: number): number {
  const attack = 1 - Math.exp(-1 / (0.004 * SR)), release = 1 - Math.exp(-1 / (ring.release * SR))
  const filter = svf(), source = SOURCES[s.texture]?.() ?? null, smoothing = 1 - Math.exp(-1 / (0.01 * SR))
  const before = (col: number) => (col > 0 ? rows[col - 1] : wrap ? rows[last] : -1)
  const end = Math.round((last + 1) * column), steady = wrap && (s.texture === 'soft' || s.texture === 'retro')
  const crossing = wrap ? Math.round(CROSSING * SR) : 0
  /** How loud the start is as it comes in, at `x` (0 to 1) of the crossing; the end goes out as
   *  its mirror. */
  const fadeIn = steady ? (x: number) => x : (x: number) => Math.sin((Math.PI / 2) * x)
  let turns = 0
  let amount = volume[rows.findIndex((r) => r >= 0)] / LOUDEST, dcIn = 0, dcOut = 0
  let phase = 0, level = 0, frequency = rowFrequency(rows.find((r) => r >= 0)!)
  let harmonics = 1, cutoff = 1000, makeUp = 1, kickFrequency = 60
  let lastColumnSeen = -1, hitAt = -1e9, crackAt = -1e9, kickPhase = 0, brown = 0, flutter = 0, flutterTarget = 0
  let crackle: { at: number; frequency: number; level: number } | null = null
  const SATURATION = Math.tanh(1.6)
  for (let i = 0; i < out.length; i++) {
    if (crossing && i >= end + crossing) break
    // Past the end of a loop that goes round: its start again (`pos`).
    const pos = crossing && i >= end ? i - end : i
    const col = Math.floor(pos / column), row = col <= last ? rows[col] : -1
    if (col !== lastColumnSeen) {
      lastColumnSeen = col
      if (row >= 0 && source && before(col) < 0) source.run?.()
      // Noise: a new run of pixels hits (and crackles); a new pixel without glide hits again.
      if (row >= 0 && s.texture === 'noise') {
        const from = before(col)
        if (from < 0) {
          hitAt = i
          crackAt = i
        } else if (!s.glide && from !== row) hitAt = i
      }
    }
    let target = 0
    if (row >= 0) {
      const to = rowFrequency(row), was = before(col)
      if (s.glide && was >= 0) {
        const from = rowFrequency(was), x = Math.min(1, (pos - col * column) / (column * 0.85))
        frequency = from + (to - from) * x
      } else frequency = to
      target = pos - col * column < ring.gate * column ? volumeGain(volume[col]) : 0
      amount += (volume[col] / LOUDEST - amount) * smoothing
    }
    level += (target - level) * (target > level ? attack : release)
    if (level < 1e-5 && target === 0) {
      out[i] = 0
      continue
    }
    let v: number
    if (s.texture === 'soft') v = Math.sin(phase) + 0.08 * Math.sin(2 * phase)
    else if (s.texture === 'retro') {
      // A band-limited triangle.
      if (!(i & 31)) harmonics = Math.max(1, Math.min(15, Math.floor(7000 / frequency)))
      v = 0
      for (let k = 1, sign = 1; k <= harmonics; k += 2, sign = -sign) v += (sign * Math.sin(k * phase)) / (k * k)
      v *= 0.81
    } else if (source) {
      // Without the slow drift of a rumble or of many grains starting at once (a high-pass at 20 Hz).
      const x = source.next(frequency, amount)
      v = x - dcIn + 0.997 * dcOut
      dcIn = x
      dcOut = v
    } else {
      // Natural noise: the row sets brightness; low rows blend in a deep brown rumble that
      // flutters. Each hit opens the filter bright and lets it darken, adds a short low kick
      // and a volume punch. Small random crackles give debris. A gentle saturation glues it.
      const sinceHit = (i - hitAt) / SR, low = clamp((400 - frequency) / 300, 0, 1), white = Math.random() * 2 - 1
      if (!(i & 31)) {
        cutoff = clamp(frequency * 4, 80, 14000) * (1 + 3 * Math.exp(-sinceHit / 0.12))
        makeUp = Math.min(3, Math.sqrt(3000 / cutoff))
        filter.set(Math.min(cutoff, 16000), 0.6)
        flutterTarget = Math.random() * 2 - 1
      }
      flutter += (flutterTarget - flutter) * 0.002
      brown = (brown + 0.04 * white) * 0.996
      const y = filter.low(white * (1 - 0.5 * low) + brown * 4 * low) * makeUp * (1 + 0.4 * low * flutter)
      kickFrequency = 45 + frequency * 0.15
      kickPhase += (TURN * kickFrequency * (1 + 1.5 * Math.exp(-sinceHit / 0.02))) / SR
      v = (y + low * 1.8 * Math.exp(-sinceHit / 0.12) * Math.sin(kickPhase)) * (1 + 0.8 * Math.exp(-sinceHit / 0.05))
      v = Math.tanh(1.6 * v) / SATURATION
      if (i - crackAt < 0.015 * SR) v += white * 1.2 * Math.exp(-(i - crackAt) / (0.004 * SR))
      if (!crackle && level > 0.05 && Math.random() < (15 + 40 * low) / SR) crackle = { at: i, frequency: 800 + Math.random() * 3000, level: 0.15 + Math.random() * 0.45 }
      if (crackle) {
        const t = (i - crackle.at) / SR
        if (t < 0.006) v += crackle.level * Math.exp(-t / 0.0015) * Math.sin(TURN * crackle.frequency * t)
        else crackle = null
      }
    }
    phase += (TURN * frequency * tune) / SR
    if (phase > TURN * 1e4) phase -= TURN * 1e4
    if (i < end) turns += (frequency * tune) / SR
    out[i] = v * level
    if (crossing) {
      if (i < crossing) out[i] *= fadeIn(i / crossing)
      else if (i >= end) out[i] *= fadeIn(1 - (i - end) / crossing)
    }
  }
  return steady && tune === 1 && turns > 0.5 ? Math.round(turns) / turns : 1
}

/**
 * A struck texture: each pixel is a hit, or each run of pixels with glide, its partials decaying
 * after an attack, with a knock or a click of noise.
 */
function struck(drawing: Drawing, tex: TextureDef, partials: Partial[], longest: number) {
  const { column, ring, out } = drawing, N = out.length
  for (const hits of runsOf(drawing)) {
    const first = hits[0], scale = ringScale(first.frequency), start = Math.floor(first.col * column)
    const detune = 1 + (Math.random() * 2 - 1) * (tex.jitter ?? 0)
    let knock: ReturnType<typeof svf> | null = null, knockLength = 0
    if (tex.knock) {
      knock = svf()
      knock.set(clamp(tex.knock.cutoff * first.frequency * detune, 200, 16000), tex.knock.q)
      knockLength = tex.knock.length * SR
    }
    const phases = partials.map(() => Math.random() * 6.28)
    const len = Math.min(N - start, Math.floor(hits.length * column + longest * scale * ring.length * 5 * SR))
    const firstAttack = 1 - Math.exp(-1 / (0.0006 * SR)), nextAttack = 1 - Math.exp(-1 / (0.006 * SR)), clickLength = Math.floor(0.003 * SR)
    const count = hits.length
    // The voice's frequency, sample by sample, while it changes (a glide into each pixel, a
    // chirp all along); after `changing` it stays at the last pixel's.
    const changing = tex.chirp ? len : Math.min(len, Math.ceil(count * column))
    const freq = new Float64Array(changing)
    for (let j = 0; j < changing; j++) {
      const h = Math.min(Math.floor(j / column), count - 1), hit = hits[h], into = j - h * column
      let f = hit.frequency
      if (h > 0) {
        const from = hits[h - 1].frequency
        f = from + (hit.frequency - from) * Math.min(1, into / (column * 0.85))
      }
      f *= detune
      if (tex.chirp) f *= 1 + tex.chirp * (1 - Math.exp(-j / (tex.chirpTime! * SR)))
      freq[j] = f
    }
    const lastFrequency = hits[count - 1].frequency * detune
    // Past the last pixel's attack and the last change of frequency, a partial only decays.
    const steady = Math.max(changing, Math.ceil((count - 1) * column + (count === 1 ? 0.002 : 0.015) * SR))
    // Each partial on its own, as a rotating phasor (c, s) rather than Math.sin every sample:
    // the same wave, many times faster (a long ring is ~5 s of every partial of every pixel).
    // The step's cosine and sine are worked out again only when the frequency changes, and
    // the phasor's length is reset now and then so rounding does not drift. A partial stops
    // once it is under 2e-4 and no attack is left; until then, one under it is silent and
    // keeps its phase.
    partials.forEach(([ratio, amount, decay], k) => {
      const fall = Math.exp(-1 / (decay * scale * ring.length * SR))
      let env = 0, c = Math.cos(phases[k]), sn = Math.sin(phases[k]), step = NaN, cosStep = 1, sinStep = 0
      const tune = (f: number) => {
        const next = (TURN * f) / SR
        if (next !== step) {
          step = next
          cosStep = Math.cos(step)
          sinStep = Math.sin(step)
        }
      }
      const renorm = () => {
        const r = Math.hypot(c, sn)
        c /= r
        sn /= r
      }
      let j = 0
      for (; j < len && j < steady; j++) {
        const h = Math.min(Math.floor(j / column), count - 1), into = j - h * column
        const attacking = h === 0 ? into < 0.002 * SR : into < 0.015 * SR
        const f = (j < changing ? freq[j] : lastFrequency) * ratio
        if (f > 16000 || (!attacking && env < 2e-4)) continue
        if (attacking) env += (hits[h].level * amount - env) * (h === 0 ? firstAttack : nextAttack)
        else env *= fall
        tune(f)
        const x = c * cosStep - sn * sinStep
        sn = sn * cosStep + c * sinStep
        c = x
        if (!(j & 1023)) renorm()
        out[start + j] += env * sn
      }
      const f = lastFrequency * ratio
      if (f > 16000 || env < 2e-4) return
      tune(f)
      // From here the partial only decays at one frequency: its level and its phase are one
      // complex number (re, im), turned and shrunk by the same step every sample. Checked
      // against 2e-4 every 1024 samples (it may run a little under it: inaudible).
      let re = env * c, im = env * sn
      const turnRe = fall * cosStep, turnIm = fall * sinStep
      for (; j < len; j++) {
        const y = re * turnRe - im * turnIm
        im = im * turnRe + re * turnIm
        re = y
        out[start + j] += im
        if (!(j & 1023) && re * re + im * im < 4e-8) break
      }
    })
    // The attack's noise: a filtered knock, or a click.
    if (knock && tex.knock) {
      for (let j = 0; j < len && j < knockLength * 5; j++) {
        knock.low(Math.random() * 2 - 1)
        out[start + j] += knock.band * tex.knock.level * first.level * 2.5 * Math.exp(-j / knockLength)
      }
    } else {
      let smooth = 0
      for (let j = 0; j < len && j < clickLength; j++) {
        smooth += 0.5 * (Math.random() * 2 - 1 - smooth)
        out[start + j] += smooth * (tex.click ?? 0) * first.level * (1 - j / clickLength)
      }
    }
  }
}

/** Drives the sound into a soft clip, then holds and crunches it or smooths it (see GritDef). */
function addGrit(out: Float32Array, grit: GritDef) {
  if (!grit.drive) return
  const clip = Math.tanh(grit.drive)
  const smoothing = grit.lowPass ? 1 - Math.exp((-6.2832 * grit.lowPass) / SR) : 1
  const steps = grit.bits ? 2 ** (grit.bits - 1) : 0
  let held = 0, smooth = 0
  for (let i = 0; i < out.length; i++) {
    let x = Math.tanh(grit.drive * out[i]) / clip
    if (grit.hold) {
      if (i % grit.hold === 0) held = x
      x = held
    }
    if (steps) x = Math.round(x * steps) / steps
    smooth += smoothing * (x - smooth)
    out[i] = smooth
  }
}

/** A small generated room, for the echo: decaying noise, darkening as it decays, in two
 *  channels. Its filter was tuned at 44.1 kHz: at another rate its step is changed to keep the
 *  same color. */
function roomIR(length: number, rate: number): Float64Array[] {
  const n = Math.ceil(length * rate)
  return [0, 1].map(() => {
    const d = new Float64Array(n)
    let y = 0
    for (let i = 0; i < n; i++) {
      const t = i / rate
      const k = 1 - (1 - (0.1 + 0.7 * Math.exp(-t / (length * 0.3)))) ** (SR / rate)
      y += k * ((Math.random() * 2 - 1) * Math.exp((-6.9 * t) / length) - y)
      d[i] = y
    }
    return d
  })
}

/** Samples (at RATE) each pass of the echo's feedback comes back late: 128 at 44.1 kHz. */
const FEEDBACK_LAG = Math.round((128 * RATE) / SR)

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
 * The echo, at RATE: the sound, plus a delay with feedback darkened by a low-pass at each
 * pass, plus a small room. It is what Web Audio made of the same graph (a DelayNode, a
 * BiquadFilterNode, a ConvolverNode normalizing its room, mixed to one channel), in plain code:
 * it works the same everywhere, in a game, and in tests.
 */
function addEcho(dry: Float32Array, echo: Echo): Float32Array {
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
  const [left, right] = roomIR(e.roomLength, RATE)
  let power = 0
  for (let i = 0; i < left.length; i++) power += left[i] * left[i] + right[i] * right[i]
  power = Math.max(0.000125, Math.sqrt(power / (2 * left.length)))
  const scale = ((0.00125 / power) * (44100 / RATE) * e.room) / 2
  const h = new Float64Array(left.length)
  for (let i = 0; i < h.length; i++) h[i] = (left[i] + right[i]) * scale
  const room = convolve(dry, h, n)
  const res = new Float32Array(n)
  for (let i = 0; i < n; i++) res[i] = out[i] + room[i]
  return res
}

/**
 * As it plays, from the sound at RATE: its peak at 0.9, then lowered to its level, its silent
 * end cut off (20 ms kept, faded), in 16-bit steps.
 */
function finish(d: Float32Array, level: number): Float32Array {
  let peak = 0, end = 0
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]))
  for (let i = d.length - 1; i >= 0; i--) {
    if (Math.abs(d[i]) > peak * 0.001) {
      end = i
      break
    }
  }
  const n = Math.max(1, Math.min(d.length, end + Math.floor(0.02 * RATE)))
  const m = peak > 0 ? (0.9 * volumeGain(level)) / peak : 1, fade = Math.floor(0.02 * RATE)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = quantize(d[i] * m * (i > n - fade ? (n - i) / fade : 1))
  return out
}

/** The sound, as it plays: mono, at RATE, 16-bit steps; null when nothing is drawn. */
export function renderSound(s: Sound): Float32Array | null {
  const dry = synthesize(s)
  return dry ? finish(addEcho(resample(dry, SR, RATE), s.echo), s.level) : null
}

/** The shortest a loop is: a shorter drawing is played over several times in it, so that its
 *  textures' randomness does not come round too often. No longer: a loop is made as fast as the
 *  longest sound. Struck textures made of partials are not: they hardly vary, and ring long. */
const LOOP_SECONDS = 2

/**
 * The sound as a loop: played over and over without a gap, as long as the drawing apart (to its
 * last pixel: columns left empty at the start are its pause), several times over in one loop if
 * it is short and varies. What rings past its end, its ring and its echo, goes on into the next time round,
 * as it would in a room: the loop is the sound made once with its tail laid back over its start,
 * which leaves no seam. `data` is the first time round (nothing rings into it yet), then the loop
 * itself, from `start` to the end, to repeat. Null when nothing is drawn.
 */
export function renderLoop(s: Sound): { data: Float32Array; start: number } | null {
  const drawn = drawnSeconds(s)
  if (!drawn) return null
  const passes = TEX[s.texture]?.partials ? 1 : Math.ceil(LOOP_SECONDS / drawn - 1e-9)
  const wet = addEcho(resample(make(s, passes, true)!, SR, RATE), s.echo), period = Math.round(passes * drawn * RATE)
  const out = new Float32Array(2 * period)
  out.set(wet.subarray(0, period))
  for (let i = 0; i < wet.length; i++) out[period + (i % period)] += wet[i]
  let peak = 0
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]))
  const m = peak > 0 ? (0.9 * volumeGain(s.level)) / peak : 1
  for (let i = 0; i < out.length; i++) out[i] = quantize(out[i] * m)
  return { data: out, start: period }
}

/** The sound without its echo: a pixel heard as it is drawn. */
export function renderDry(s: Sound): Float32Array | null {
  const dry = synthesize(s)
  return dry ? finish(resample(dry, SR, RATE), s.level) : null
}
