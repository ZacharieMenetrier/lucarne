// What goes over the network between a host and a guest: each player's picture (see
// pictures.ts), as text, and only what changed.
//
// A picture is sent by names, never by pixels: a sprite by its name and frame, text by its
// font's name. The guest has its own copy of the game (joining checks they are the same), and
// paints from it. Each actor's calls are kept as one piece of text: an actor that drew the
// same as before is not sent again, only where it is.
//
// Packets are lost or come out of order (the play channel never resends: an old picture is
// worth nothing). So each packet is the difference from a picture the guest said it has (its
// last acknowledged one), and stands on its own; with none acknowledged yet, it is a whole
// picture. The host keeps the pictures it sent until the guest acknowledges a later one.

import { font, type Font } from '../fonts'
import type { Drawn, Picture } from '../pictures'
import type { Call } from '../screen'
import { findSprite } from '../sprites'

/** A picture as text, by part: what two pictures are compared by. */
export interface Wire {
  ms: number
  cam: [number, number, number, number]
  ground: string
  ui: string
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

function writeCalls(calls: readonly Call[]): string {
  return JSON.stringify(calls.map((c) => {
    switch (c.op) {
      case 'clear':
        return ['c', c.color]
      case 'rect':
        return ['r', r(c.x), r(c.y), r(c.w), r(c.h), c.color]
      case 'sprite':
        return c.flip ? ['s', c.sprite.name, c.frame, r(c.x), r(c.y), 1] : ['s', c.sprite.name, c.frame, r(c.x), r(c.y)]
      case 'panel':
        return ['p', c.sprite.name, c.frame, r(c.x), r(c.y), r(c.w), r(c.h)]
      case 'text':
        return c.width === undefined ? ['t', c.text, r(c.x), r(c.y), c.color, c.font.name] : ['t', c.text, r(c.x), r(c.y), c.color, c.font.name, c.width]
    }
  }))
}

/** Calls from text, with this machine's sprites and fonts: what it has not is left out. */
export function readCalls(text: string): Call[] {
  const out: Call[] = []
  for (const c of JSON.parse(text) as unknown[][]) {
    switch (c[0]) {
      case 'c':
        out.push({ op: 'clear', color: c[1] as string })
        break
      case 'r':
        out.push({ op: 'rect', x: c[1] as number, y: c[2] as number, w: c[3] as number, h: c[4] as number, color: c[5] as string })
        break
      case 's': {
        const s = findSprite(c[1] as string)
        if (s) out.push({ op: 'sprite', sprite: s, frame: Math.min(c[2] as number, s.frames - 1), x: c[3] as number, y: c[4] as number, flip: c[5] === 1 })
        break
      }
      case 'p': {
        const s = findSprite(c[1] as string)
        if (s) out.push({ op: 'panel', sprite: s, frame: Math.min(c[2] as number, s.frames - 1), x: c[3] as number, y: c[4] as number, w: c[5] as number, h: c[6] as number })
        break
      }
      case 't': {
        const f = fontNamed(c[5] as string)
        if (f) out.push(c[6] === undefined ? { op: 'text', text: c[1] as string, x: c[2] as number, y: c[3] as number, color: c[4] as string, font: f } : { op: 'text', text: c[1] as string, x: c[2] as number, y: c[3] as number, color: c[4] as string, font: f, width: c[6] as number })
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
  return { ms: d.ms, cam: d.cam, ground: d.ground ?? base?.ground ?? '[]', ui: d.ui ?? base?.ui ?? '[]', world: d.world ?? base?.world ?? EMPTY_WORLD, cells, at, calls }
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
