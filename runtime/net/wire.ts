// What goes over the network between a host and a guest: each player's picture (see
// pictures.ts), as text, and only what changed.
//
// A picture is sent by names, never by pixels: a sprite by its name and frame, text by its
// font's name. The guest has its own copy of the game (joining checks they are the same), and
// paints from it. Each actor's calls are kept as one piece of text: an actor that drew the
// same as before is not sent again, only where it is. A shader goes by its name and the values
// given (a sprite among them by name, frame and mirroring): one whose values change every
// update has its actor sent every update.
//
// Packets are lost or come out of order (the play channel never resends: an old picture is
// worth nothing). So each packet is the difference from a picture the guest said it has (its
// last acknowledged one), and stands on its own; with none acknowledged yet, it is a whole
// picture. The host keeps the pictures it sent until the guest acknowledges a later one.

import { font, type Font } from '../fonts'
import type { Drawn, Picture } from '../pictures'
import type { Call, Paint } from '../screen'
import { Shader, shaderFrom } from '../shader'
import { Sprite, findSprite } from '../sprites'

/** A picture as text, by part: what two pictures are compared by. */
export interface Wire {
  ms: number
  cam: [number, number, number, number]
  ground: string
  ui: string
  /** The actor this player steers, as text (see predict.ts): '' for none. */
  steers?: string
  /** Which maps are in the world (see `worldText` in maps.ts). */
  world: string
  /** The changed cells seen, `"<map> <place>"` to what each holds (see `editedCells` in maps.ts). */
  cells: Map<string, string>
  /** Each actor's place (x, y, from x, from y) and layer, by creation order. */
  at: Map<number, [number, number, number, number, number]>
  /** Each actor's calls, as text, by creation order. */
  calls: Map<number, string>
}

/** The difference from one picture to the next, as sent. */
export interface Delta {
  ms: number
  cam: [number, number, number, number]
  ground?: string
  ui?: string
  world?: string
  /** Who they steer, when it changed. */
  steers?: string
  /** Changed cells seen that the guest does not have so: [key, what it holds]. None if left out. */
  cells?: [string, string][]
  /** Cells no longer sent: as their file has them again, or out of sight. None if left out. */
  plain?: string[]
  /** Actors that moved (or changed layer), or are new: [order, x, y, fx, fy, layer]. */
  at: [number, number, number, number, number, number][]
  /** Actors that drew something else, or are new: [order, calls]. */
  calls: [number, string][]
  /** Actors gone from the picture. */
  gone: number[]
}

/** A world with every map of the files and no copy: what a guest has before the host says otherwise. */
const EMPTY_WORLD = '{"copies":[],"removed":[]}'

/** Two decimals: what a guest needs to place things between display pixels. */
const r = (v: number) => Math.round(v * 100) / 100

/**
 * The text of calls already written, by their list: an actor drawn once for every player (see
 * pictures.ts), and the ground, are the same list in each guest's picture, written once.
 * A recorded list never changes.
 */
const written = new WeakMap<readonly Call[], string>()

/** Calls as text: sprites and fonts by name. */
export function callsText(calls: readonly Call[]): string {
  let text = written.get(calls)
  if (text === undefined) written.set(calls, (text = writeCalls(calls)))
  return text
}

/** Six significant digits: a shader's value as the GPU reads it (a float), shorter. */
const digits = (v: number) => Number(v.toPrecision(6))

/** A shader as text: [name, values], a sprite among them as [name, frame] or [name, frame, 1] mirrored. */
function writeShader(s: Shader): unknown[] {
  const values: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s.values)) {
    if (v instanceof Sprite) values[k] = v.flipX ? [v.name, v.frame, 1] : [v.name, v.frame]
    else if (typeof v === 'number') values[k] = digits(v)
    else if (typeof v === 'object' && v) values[k] = { x: digits((v as { x: number }).x), y: digits((v as { y: number }).y) }
    else values[k] = v
  }
  return [s.name, values]
}

/** A shader from text, with this machine's shaders and sprites: null when it has not that shader. */
function readShader(w: unknown): Shader | null {
  if (!Array.isArray(w)) return null
  const values: Record<string, unknown> = {}
  for (const [k, v] of Object.entries((w[1] ?? {}) as Record<string, unknown>)) {
    if (!Array.isArray(v)) {
      values[k] = v
      continue
    }
    const s = findSprite(v[0] as string)
    if (s) values[k] = s.art.stills[Math.min(v[1] as number, s.frames - 1)].at(0, 0, v[2] === 1)
  }
  return shaderFrom(w[0] as string, values)
}

const paintText = (p: Paint) => (typeof p === 'string' ? p : writeShader(p))
/** A color as sent, or a shader: null when this machine has not that shader. */
const readPaint = (p: unknown): Paint | null => (typeof p === 'string' ? p : readShader(p))

function writeCalls(calls: readonly Call[]): string {
  return JSON.stringify(calls.map((c) => {
    switch (c.op) {
      case 'clear':
        return ['c', paintText(c.color)]
      case 'rect':
        return ['r', r(c.x), r(c.y), r(c.w), r(c.h), paintText(c.color)]
      case 'sprite': {
        const s = ['s', c.sprite.name, c.frame, r(c.x), r(c.y)]
        if (c.shader) return [...s, c.flip ? 1 : 0, writeShader(c.shader)]
        return c.flip ? [...s, 1] : s
      }
      case 'panel': {
        const p = ['p', c.sprite.name, c.frame, r(c.x), r(c.y), r(c.w), r(c.h)]
        return c.shader ? [...p, writeShader(c.shader)] : p
      }
      case 'set':
        // Exact: a value may be what things are sorted by, which must not differ on a guest.
        return ['v', c.values]
      case 'text':
        return c.width === undefined ? ['t', c.text, r(c.x), r(c.y), paintText(c.color), c.font.name] : ['t', c.text, r(c.x), r(c.y), paintText(c.color), c.font.name, c.width]
    }
  }))
}

/** Calls from text, with this machine's sprites and fonts: what it has not is left out. */
export function readCalls(text: string): Call[] {
  const out: Call[] = []
  for (const c of JSON.parse(text) as unknown[][]) {
    switch (c[0]) {
      case 'c': {
        const color = readPaint(c[1])
        if (color) out.push({ op: 'clear', color })
        break
      }
      case 'r': {
        const color = readPaint(c[5])
        if (color) out.push({ op: 'rect', x: c[1] as number, y: c[2] as number, w: c[3] as number, h: c[4] as number, color })
        break
      }
      case 's': {
        const s = findSprite(c[1] as string)
        if (!s) break
        const call: Call = { op: 'sprite', sprite: s, frame: Math.min(c[2] as number, s.frames - 1), x: c[3] as number, y: c[4] as number, flip: c[5] === 1 }
        const shader = c[6] === undefined ? null : readShader(c[6])
        out.push(shader ? { ...call, shader } : call)
        break
      }
      case 'p': {
        const s = findSprite(c[1] as string)
        if (!s) break
        const call: Call = { op: 'panel', sprite: s, frame: Math.min(c[2] as number, s.frames - 1), x: c[3] as number, y: c[4] as number, w: c[5] as number, h: c[6] as number }
        const shader = c[7] === undefined ? null : readShader(c[7])
        out.push(shader ? { ...call, shader } : call)
        break
      }
      case 'v':
        out.push({ op: 'set', values: Object.freeze({ ...(c[1] as Record<string, unknown>) }) })
        break
      case 't': {
        const f = fontNamed(c[5] as string)
        const color = readPaint(c[4])
        if (f && color) out.push(c[6] === undefined ? { op: 'text', text: c[1] as string, x: c[2] as number, y: c[3] as number, color, font: f } : { op: 'text', text: c[1] as string, x: c[2] as number, y: c[3] as number, color, font: f, width: c[6] as number })
        break
      }
    }
  }
  return out
}

function fontNamed(name: string): Font | null {
  try {
    return font(name)
  } catch {
    return null
  }
}

/** A picture as text. */
export function toWire(pic: Picture): Wire {
  const at = new Map<number, [number, number, number, number, number]>()
  const calls = new Map<number, string>()
  for (const d of pic.actors) {
    at.set(d.order, [r(d.x), r(d.y), r(d.fx), r(d.fy), d.layer])
    calls.set(d.order, callsText(d.calls))
  }
  const c = pic.camera
  return { ms: pic.ms, cam: [r(c.x), r(c.y), r(c.fx), r(c.fy)], ground: callsText(pic.ground), ui: callsText(pic.ui), world: pic.world, cells: pic.cells, at, calls }
}

const same = (a: readonly number[] | undefined, b: readonly number[]) => !!a && a.length === b.length && a.every((v, i) => v === b[i])

/** What changed from `base` (null: nothing, a whole picture) to `next`. */
export function diff(base: Wire | null, next: Wire): Delta {
  const d: Delta = { ms: next.ms, cam: next.cam, at: [], calls: [], gone: [] }
  if (!base || base.ground !== next.ground) d.ground = next.ground
  if (!base || base.ui !== next.ui) d.ui = next.ui
  if (!base || base.world !== next.world) d.world = next.world
  if ((base?.steers ?? '') !== (next.steers ?? '')) d.steers = next.steers ?? ''
  // A game that changes no tile sends neither.
  for (const [k, text] of next.cells) if (base?.cells.get(k) !== text) (d.cells ??= []).push([k, text])
  if (base) for (const k of base.cells.keys()) if (!next.cells.has(k)) (d.plain ??= []).push(k)
  for (const [order, p] of next.at) if (!same(base?.at.get(order), p)) d.at.push([order, ...p])
  for (const [order, text] of next.calls) if (base?.calls.get(order) !== text) d.calls.push([order, text])
  if (base) for (const order of base.at.keys()) if (!next.at.has(order)) d.gone.push(order)
  return d
}

/** `base` (null: nothing) with a difference applied: the picture the host sent. */
export function apply(base: Wire | null, d: Delta): Wire {
  const at = new Map(base?.at)
  const calls = new Map(base?.calls)
  const cells = new Map(base?.cells)
  for (const k of d.plain ?? []) cells.delete(k)
  for (const [k, text] of d.cells ?? []) cells.set(k, text)
  for (const order of d.gone) {
    at.delete(order)
    calls.delete(order)
  }
  for (const [order, x, y, fx, fy, layer] of d.at) at.set(order, [x, y, fx, fy, layer])
  for (const [order, text] of d.calls) calls.set(order, text)
  return { ms: d.ms, cam: d.cam, ground: d.ground ?? base?.ground ?? '[]', ui: d.ui ?? base?.ui ?? '[]', world: d.world ?? base?.world ?? EMPTY_WORLD, steers: d.steers ?? base?.steers, cells, at, calls }
}

/**
 * The picture to paint, from its text. `known` keeps the calls read before, by their text:
 * an actor that drew the same is not read again.
 */
export function fromWire(w: Wire, update: number, known: Map<string, Call[]>): Picture {
  const read = (text: string) => {
    let calls = known.get(text)
    if (!calls) known.set(text, (calls = readCalls(text)))
    return calls
  }
  const actors: Drawn[] = []
  for (const [order, [x, y, fx, fy, layer]] of w.at) actors.push({ order, x, y, fx, fy, layer, calls: read(w.calls.get(order) ?? '[]') })
  actors.sort((a, b) => a.order - b.order)
  const [x, y, fx, fy] = w.cam
  return { update, ms: w.ms, camera: { x, y, fx, fy }, ground: read(w.ground), actors, ui: read(w.ui), world: w.world, cells: w.cells }
}
