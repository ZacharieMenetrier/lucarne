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

/** The sound source of the whole sound, one per sound. Held ones join neighbouring pixels into
 *  one line; struck ones make each pixel a hit. The order is the sound code's (editor). */
export const TEXTURES = ['soft', 'pluck', 'glass', 'retro', 'noise', 'wood', 'water', 'metal', 'click'] as const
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

/** A held texture joins neighbouring pixels into one line. */
export const isHeld = (t: Texture) => t === 'soft' || t === 'retro' || t === 'noise'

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

const TEX: Record<Texture, TextureDef> = {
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
  /** Each column's row, -1 where it is empty. */
  rows: number[]
  last: number
  /** Samples per column. */
  column: number
  ring: (typeof RING)[Ring]
  out: Float32Array
}

/**
 * The sound before echo, at 44.1 kHz, mono, its peak at 0.9 and its grit applied; null when
 * nothing is drawn. Plain code, without Web Audio.
 */
export function synthesize(s: Sound): Float32Array | null {
  const last = lastColumn(s)
  if (last < 0) return null
  const tex = TEX[s.texture]
  const seconds = SPEED_SECONDS[s.speed], column = seconds * SR
  const ring = RING[s.ring]
  const rows = s.pitch.map((r) => (r === null ? -1 : r))
  const partials = tex.partials ?? []
  const longest = Math.max(0, ...partials.map((p) => p[2]))
  let tail = 0.05 + ring.release * 7
  if (!isHeld(s.texture)) {
    let lowest = 1e9
    rows.forEach((r) => {
      if (r >= 0) lowest = Math.min(lowest, rowFrequency(r))
    })
    tail = Math.min(5, longest * ringScale(lowest) * ring.length * 5)
  }
  const out = new Float32Array(Math.ceil(((last + 1) * seconds + tail) * SR))
  const drawing: Drawing = { sound: s, rows, last, column, ring, out }
  if (isHeld(s.texture)) held(drawing)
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
 * A held texture (soft, retro, noise): one voice through the whole drawing, neighbouring pixels
 * joined in one line, its level following each column's volume.
 */
function held({ sound: s, rows, last, column, ring, out }: Drawing) {
  const attack = 1 - Math.exp(-1 / (0.004 * SR)), release = 1 - Math.exp(-1 / (ring.release * SR))
  const filter = svf()
  let phase = 0, level = 0, frequency = rowFrequency(rows.find((r) => r >= 0)!)
  let harmonics = 1, cutoff = 1000, makeUp = 1, kickFrequency = 60
  let lastColumnSeen = -1, hitAt = -1e9, crackAt = -1e9, kickPhase = 0, brown = 0, flutter = 0, flutterTarget = 0
  let crackle: { at: number; frequency: number; level: number } | null = null
  const SATURATION = Math.tanh(1.6)
  for (let i = 0; i < out.length; i++) {
    const col = Math.floor(i / column), row = col <= last ? rows[col] : -1
    if (col !== lastColumnSeen) {
      lastColumnSeen = col
      // Noise: a new run of pixels hits (and crackles); a new pixel without glide hits again.
      if (row >= 0 && s.texture === 'noise') {
        const before = col > 0 ? rows[col - 1] : -1
        if (before < 0) {
          hitAt = i
          crackAt = i
        } else if (!s.glide && before !== row) hitAt = i
      }
    }
    let target = 0
    if (row >= 0) {
      const to = rowFrequency(row), before = col > 0 ? rows[col - 1] : -1
      if (s.glide && before >= 0) {
        const from = rowFrequency(before), x = Math.min(1, (i - col * column) / (column * 0.85))
        frequency = from + (to - from) * x
      } else frequency = to
      target = i - col * column < ring.gate * column ? volumeGain(s.volume[col]) : 0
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
    phase += (TURN * frequency) / SR
    if (phase > TURN * 1e4) phase -= TURN * 1e4
    out[i] = v * level
  }
}

/**
 * A struck texture: each pixel is a hit, or each run of pixels with glide, its partials decaying
 * after an attack, with a knock or a click of noise.
 */
function struck({ sound: s, rows, last, column, ring, out }: Drawing, tex: TextureDef, partials: Partial[], longest: number) {
  const N = out.length
  const voices: { col: number; frequency: number; level: number }[][] = []
  for (let c = 0; c <= last; c++) {
    if (rows[c] < 0) continue
    const hit = { col: c, frequency: rowFrequency(rows[c]), level: volumeGain(s.volume[c]) }
    if (s.glide && c > 0 && rows[c - 1] >= 0 && voices.length) voices[voices.length - 1].push(hit)
    else voices.push([hit])
  }
  for (const hits of voices) {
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

/** The sound without its echo: a pixel heard as it is drawn. */
export function renderDry(s: Sound): Float32Array | null {
  const dry = synthesize(s)
  return dry ? finish(resample(dry, SR, RATE), s.level) : null
}
