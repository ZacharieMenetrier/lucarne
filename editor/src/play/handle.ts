// What the AI handle (`window.lucarne`, see play.ts) says of the game as it runs: its actors and
// its services, as JSON. No DOM here: the tests read a game the same way.

import { isAnimation } from '../../../runtime/animation'
import { Box } from '../../../runtime/collision'
import { Signal } from '../../../runtime/scripts'
import { serviceNamed, serviceNames } from '../../../runtime/services'
import { loopsAt } from '../../../runtime/sound/sounds'
import { Sprite } from '../../../runtime/sprites'
import { Actor, actorName, schemaOf, trackOf, worldActors, worldBoxes } from '../../../runtime/world'

const round = (v: number) => Math.round(v * 1000) / 1000

/**
 * A value as the AI handle shows it, JSON-safe: an actor as `{ actor, id }`, an animation as
 * `{ sprite, frame, speed }` (and its place, `x`, `y`, `flipX`, when it has one), a signal as
 * "signal", a sprite by its name (`{ sprite, frame, x, y, flipX }` when it is not frame 0 at
 * (0, 0)), a box as `{ x, y, width, height, tag }`; numbers rounded; what has no plain form (a
 * function, an object of a class) is left out (undefined).
 */
export function plain(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? round(v) : String(v)
  if (typeof v !== 'object' || depth > 8) return undefined
  if (v instanceof Actor) return { actor: actorName(v.constructor) ?? v.constructor.name, id: v.id }
  if (isAnimation(v)) return { sprite: v.sprite.name, frame: v.frame, speed: v.speed, ...placed(v.x, v.y, v.flipX) }
  if (v instanceof Signal) return 'signal'
  if (v instanceof Sprite) return v.frame || v.x || v.y || v.flipX ? { sprite: v.name, frame: v.frame, ...placed(v.x, v.y, v.flipX) } : v.name
  if (v instanceof Box) return { x: round(v.x), y: round(v.y), width: round(v.width), height: round(v.height), tag: v.tag }
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1) ?? null)
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    const p = plain(x, depth + 1)
    if (p !== undefined) out[k] = p
  }
  return out
}

/** Each actor's name, id, map, position and layer (and `frozen: true` when it is, by its own freeze or its map's, and `loops`, the names of the sounds looping at it); its declared values,
 * then its plain fields as they are now; and its box where it is in the world, to check walls
 * without a picture. */
export function describeActors() {
  return worldActors().filter((t) => !t.removed).map(describeActor)
}

/** One actor, as `describeActors` lists it. */
export function describeActor(t: Actor) {
  const out: Record<string, unknown> = { actor: actorName(t.constructor) ?? t.constructor.name, id: t.id, map: t.map, x: round(t.x), y: round(t.y), layer: t.layer }
  // Its own freeze or its map's: whether it runs (game.frozen is said by step).
  if (trackOf(t).frozen) out.frozen = true
  const loops = loopsAt(t)
  if (loops.length) out.loops = loops
  const fields = t as unknown as Record<string, unknown>
  for (const d of schemaOf(t.constructor).declarations) out[d.name] = plain(fields[d.name]) ?? null
  for (const [k, v] of Object.entries(t)) {
    if (k in out) continue
    const p = plain(v)
    if (p !== undefined) out[k] = p
  }
  if (t.box) {
    const { x, y, width, height, tag } = t.box
    out.box = { x: round(t.x + x), y: round(t.y + y), width, height, tag }
  }
  return out
}

/**
 * The boxes of the world, in world pixels: each actor's physics box (`kind: 'box'`), then the
 * areas occupied in the last update (`kind: 'area'`, what queries read in the next one), with
 * whose they are and their tag. Hits are checked with it without a picture.
 */
export function describeBoxes() {
  return worldBoxes().map((b) => ({ actor: actorName(b.actor.constructor) ?? b.actor.constructor.name, id: b.actor.id, kind: b.kind, tag: b.tag, x: round(b.x), y: round(b.y), width: round(b.width), height: round(b.height) }))
}

/** A place, when it is not (0, 0) unmirrored. */
function placed(x: number, y: number, flipX: boolean) {
  return { ...(x || y ? { x: round(x), y: round(y) } : {}), ...(flipX ? { flipX } : {}) }
}

/** Each service's plain fields, by name. */
export function describeServices() {
  const out: Record<string, Record<string, unknown>> = {}
  for (const name of serviceNames()) {
    const s = serviceNamed(name)
    if (!s) continue
    out[name] = plain(Object.fromEntries(Object.entries(s))) as Record<string, unknown>
  }
  return out
}

