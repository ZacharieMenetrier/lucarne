// What an actor or a service is, as text: the fields the machine it lives on sends to the
// machines that show it, and how such a machine sets them on its own copy.
//
// A game declares nothing for this. Every plain field is sent, as it is: numbers, text, lists
// and plain objects, Maps and Sets; an actor, a service or a player by who it is (the copy on
// the other machine is put there); a sprite, a sound or a song by name; an animation by what
// it plays and where it is in it; an object of one of the game's own classes by its fields,
// set on an object of the same class. What cannot be sent stays as the copy's own class made
// it: a signal, a script's handle, a function, a camera. A `#private` field is never sent: it
// stays on the server (the cards of another player's hand), and `draw()` cannot read it.
//
// `draw()` and `ui()` run on the player's machine, from these fields: what they read must be
// in plain fields.

import { animationFrom, animationState, isAnimation, type AnimationState } from '../animation'
import { Camera } from '../camera'
import { Box } from '../collision'
import { Input, Pointer } from '../input'
import { Player, playerNumbered } from '../players'
import { Waiting, type OwnerState } from '../scripts'
import { Service, serviceName, serviceNamed } from '../services'
import { Shader } from '../shader'
import { Song, song } from '../sound/music'
import { Loop, Sound, findSound } from '../sound/sounds'
import { Sprite, findSprite } from '../sprites'
import { Actor, trackOf } from '../world'

/** A value as sent: JSON, where an object with `$` is something that is not plain data. */
type Sent = unknown

/** Kept as the copy has it: nothing is sent (a signal, a function…). */
const KEEP = { $: 'x' }
const UNDEFINED = { $: 'u' }

/** The actors a text names, by number: the server sends them along, so that the copy finds them. */
let naming: Set<number> | null = null
/** The objects being encoded, outermost first: one found again holds itself. */
const inside: object[] = []

function enc(v: unknown): Sent {
  switch (typeof v) {
    case 'number':
      return Number.isFinite(v) ? v : { $: 'f', v: String(v) }
    case 'string':
    case 'boolean':
      return v
    case 'undefined':
      return UNDEFINED
    case 'function':
    case 'symbol':
    case 'bigint':
      return KEEP
  }
  if (v === null) return null
  const o = v as object
  if (o instanceof Actor) {
    const k = trackOf(o)
    if (k.removed) return { $: 'a', o: -1 }
    naming?.add(k.order)
    return { $: 'a', o: k.order }
  }
  if (o instanceof Sprite) return { $: 's', n: o.name, f: o.frame, x: o.x, y: o.y, m: o.flipX ? 1 : 0 }
  if (isAnimation(o)) return { $: 'n', s: animationState(o) }
  if (o instanceof Service) return { $: 'v', n: serviceName(o) }
  if (o instanceof Player) return o.here ? { $: 'p', n: o.number } : null
  if (o instanceof Box) return { $: 'b', b: [o.x, o.y, o.width, o.height, o.slot] }
  if (o instanceof Sound) return { $: 'd', n: o.name }
  if (o instanceof Song) return { $: 'g', n: o.name }
  if (o instanceof Waiting || o instanceof Camera || o instanceof Input || o instanceof Pointer || o instanceof Loop) return KEEP
  if (o instanceof WeakMap || o instanceof WeakSet || o instanceof Promise || ArrayBuffer.isView(o) || o instanceof ArrayBuffer) return KEEP
  if (typeof (o as { next?: unknown }).next === 'function' && typeof (o as { [Symbol.iterator]?: unknown })[Symbol.iterator] === 'function') return KEEP
  if (inside.includes(o)) throw new Error('it holds itself (an object that leads back to itself): keep an id, or the actor, instead')
  inside.push(o)
  try {
    if (Array.isArray(o)) return o.map(enc)
    if (o instanceof Map) return { $: 'M', e: [...o].map(([k, x]) => [enc(k), enc(x)]) }
    if (o instanceof Set) return { $: 'S', e: [...o].map(enc) }
    const fields: Record<string, Sent> = {}
    for (const key of Object.keys(o)) fields[key] = enc((o as Record<string, unknown>)[key])
    const proto = Object.getPrototypeOf(o)
    if (proto === Object.prototype || proto === null) return '$' in fields ? { $: 'o', v: fields } : fields
    return { $: 'c', c: (proto.constructor as Function | undefined)?.name ?? '', v: fields }
  } finally {
    inside.pop()
  }
}

/** The fields of an actor or a service, as text; `names` gets the actors they name. `who` names it in an error. */
export function fieldsText(owner: object, who: string, names: Set<number> | null): string {
  const out: Record<string, Sent> = {}
  naming = names
  try {
    for (const key of Object.keys(owner)) {
      try {
        out[key] = enc((owner as Record<string, unknown>)[key])
      } catch (err) {
        throw new Error(`${who}.${key} cannot be sent to the players online: ${(err as Error).message}.`)
      }
    }
  } finally {
    naming = null
    inside.length = 0
  }
  return JSON.stringify(out)
}

/**
 * Any value as text, to send by itself (what is asked of an actor on another machine, and its
 * answer). Unlike a field, it has no copy to stay as it is on: what cannot be sent is refused,
 * `what` naming it.
 */
export function valueText(v: unknown, what: string): string {
  let text: string
  try {
    text = JSON.stringify(enc(v))
  } catch (err) {
    throw new Error(`${what} cannot be sent to another machine: ${(err as Error).message}.`)
  } finally {
    inside.length = 0
  }
  if (text.includes('{"$":"x"}')) throw new Error(`${what} cannot be sent to another machine: it holds a function, a signal, a script or a camera. Send plain values, actors, players, sprites and sounds.`)
  return text
}

// --- On the player's machine ---------------------------------------------------------

/** What decoding needs of the world it decodes into. */
export interface Decoding {
  /** The copy of the actor the server numbered so, or null. */
  actor(order: number): Actor | null
}

let world: Decoding = { actor: () => null }
/** Whose fields are being set: an animation made anew plays on its clock. */
let ownerNow: OwnerState | null = null
/** The game's own classes met so far, by name: an object of one is made again as one. */
const classes = new Map<string, object>([['Shader', Shader.prototype]])

function dec(v: Sent, old: unknown): unknown {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) {
    const was = Array.isArray(old) ? old : null
    return v.map((x, i) => dec(x, was?.[i]))
  }
  const o = v as { $?: string } & Record<string, any>
  switch (o.$) {
    case undefined:
      return plain(o, old)
    case 'x':
      return old
    case 'u':
      return undefined
    case 'f':
      return Number(o.v)
    case 'a':
      return world.actor(o.o)
    case 's': {
      const s = findSprite(String(o.n))
      return s ? (old instanceof Sprite && old.art === s.art && old.frame === o.f && old.x === o.x && old.y === o.y && old.flipX === (o.m === 1) ? old : new Sprite(s.art, o.f, o.x, o.y, o.m === 1)) : null
    }
    case 'n':
      return animationFrom(o.s as AnimationState, old, ownerNow)
    case 'v':
      return serviceNamed(String(o.n))
    case 'p':
      return playerNumbered(o.n)
    case 'b':
      return old instanceof Box && old.x === o.b[0] && old.y === o.b[1] && old.width === o.b[2] && old.height === o.b[3] && old.slot === o.b[4] ? old : new Box(o.b[0], o.b[1], o.b[2], o.b[3], o.b[4])
    case 'd':
      return findSound(String(o.n))
    case 'g':
      try {
        return song(String(o.n))
      } catch {
        return null
      }
    case 'M': {
      const was = old instanceof Map ? old : null
      const out = new Map<unknown, unknown>()
      for (const [k, x] of o.e as [Sent, Sent][]) {
        const key = dec(k, undefined)
        out.set(key, dec(x, was?.get(key)))
      }
      return out
    }
    case 'S':
      return new Set((o.e as Sent[]).map((x) => dec(x, undefined)))
    case 'o':
      return plain(o.v, old)
    case 'c': {
      // The copy's own object of that class when it has one (its field made it), kept the same.
      let into = old !== null && typeof old === 'object' && !Array.isArray(old) && old.constructor?.name === o.c ? (old as Record<string, unknown>) : null
      if (into) classes.set(o.c, Object.getPrototypeOf(into))
      else into = Object.create(classes.get(o.c) ?? Object.prototype) as Record<string, unknown>
      setFields(into, o.v)
      return into
    }
  }
  return old
}

function plain(fields: Record<string, Sent>, old: unknown): Record<string, unknown> {
  const was = old !== null && typeof old === 'object' ? (old as Record<string, unknown>) : null
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(fields)) out[key] = dec(fields[key], was?.[key])
  return out
}

function setFields(into: Record<string, unknown>, fields: Record<string, Sent>) {
  for (const key of Object.keys(fields)) {
    let old: unknown
    try {
      old = into[key]
    } catch {
      continue
    }
    const v = dec(fields[key], old)
    if (v === old) continue
    try {
      into[key] = v
    } catch {
      // A field that cannot be set here (a link to an actor this machine was not sent, a getter): left as it is.
    }
  }
}

/** Sets the fields a text holds on a copy (an actor's, a service's), whose animations play on `owner`'s clock. */
export function setFieldsFrom(into: object, fields: Record<string, Sent>, owner: OwnerState | null, decoding: Decoding) {
  world = decoding
  // One copy's fields may be set while another's are (a field names an actor made on the spot).
  const outer = ownerNow
  ownerNow = owner
  try {
    setFields(into as Record<string, unknown>, fields)
  } finally {
    ownerNow = outer
  }
}

/** One value a text holds, by itself: what a copy is built with (its header's values). */
export function valueFrom(v: Sent, decoding: Decoding): unknown {
  world = decoding
  return dec(v, undefined)
}

/** Remembers the classes of the objects a copy's own fields made: one sent later is made as one of them. */
export function learnClasses(owner: object) {
  for (const key of Object.keys(owner)) {
    let v: unknown
    try {
      v = (owner as Record<string, unknown>)[key]
    } catch {
      continue
    }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) continue
    const proto = Object.getPrototypeOf(v)
    const name = (proto?.constructor as Function | undefined)?.name
    if (proto && proto !== Object.prototype && name && !classes.has(name)) classes.set(name, proto)
  }
}
