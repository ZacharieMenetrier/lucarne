// What the AI handle (`window.lucarne`, see play.ts) says of the game as it runs: its actors and
// its services, as JSON. No DOM here: the tests read a game the same way.

import { isAnimation } from '../../runtime/animation'
import { Signal } from '../../runtime/scripts'
import { serviceNamed, serviceNames } from '../../runtime/services'
import { Sprite } from '../../runtime/sprites'
import { Actor, actorName, schemaOf, worldActors } from '../../runtime/world'

const round = (v: number) => Math.round(v * 1000) / 1000

/**
 * A value as the AI handle shows it, JSON-safe: an actor as `{ actor, id }`, an animation as
 * `{ sprite, frame, speed }`, a signal as "signal", a sprite by its name; numbers rounded;
 * what has no plain form (a function, an object of a class) is left out (undefined).
 */
export function plain(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? round(v) : String(v)
  if (typeof v !== 'object' || depth > 8) return undefined
  if (v instanceof Actor) return { actor: actorName(v.constructor) ?? v.constructor.name, id: v.id }
  if (isAnimation(v)) return { sprite: v.sprite.name, frame: v.frame, speed: v.speed }
  if (v instanceof Signal) return 'signal'
  if (v instanceof Sprite) return v.name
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

/** Each actor's name, id, map and position (and `frozen: true` when it is); its declared values,
 * then its plain fields as they are now; and its box where it is in the world, to check walls
 * without a picture. */
export function describeActors() {
  return worldActors()
    .filter((t) => !t.removed)
    .map((t) => {
      const out: Record<string, unknown> = { actor: actorName(t.constructor) ?? t.constructor.name, id: t.id, map: t.map, x: round(t.x), y: round(t.y) }
      if (t.frozen) out.frozen = true
      const fields = t as unknown as Record<string, unknown>
      for (const d of schemaOf(t.constructor).declarations) out[d.name] = plain(fields[d.name]) ?? null
      for (const [k, v] of Object.entries(t)) {
        if (k in out) continue
        const p = plain(v)
        if (p !== undefined) out[k] = p
      }
      if (t.box) {
        const { x, y, width, height } = t.box
        out.box = { x: round(t.x + x), y: round(t.y + y), width, height }
      }
      return out
    })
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

