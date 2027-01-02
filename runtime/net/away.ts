// On the server: the actors that live on a guest's machine.
//
// A guest's machine runs its own player's actors for real (world.ts, "Where an actor lives")
// and sends, with each message of buttons, what they are now: their kind, place and fields, as
// the same named parts the server sends (snapshot.ts). The server holds a copy of each, set
// from those parts once per update, and sends the copies on to the other players like any
// actor. Nothing of the server's own is ever set from a guest: only the actors the server
// spawned for that player, and the ones that player's machine spawned, numbered in its own
// range.
//
// The server may still take one out (`remove()`: the player left, the round is over): an
// actor it spawned for the player is then no longer sent to them, and their machine removes
// it; one their machine spawned is named in the list of the refused (`refused`, sent with
// each snapshot) until that machine stops sending it.

import { Box } from '../collision'
import { playerNumbered } from '../players'
import { currentUpdate } from '../time'
import { Actor, MACHINE, actorClasses, actorNumbered, makeReplica, putCopy, relistTrack, removeCopy, schemaOf, setActorPlayer, trackOf, type Track } from '../world'
import { learnClasses, setFieldsFrom, valueFrom, type Decoding } from './state'
import type { Parts } from './wire'

/** A copy further than this from where it was is put there at once, not shown on the way: a teleport, in game pixels. */
const FAR = 48

const decoding: Decoding = { actor: actorNumbered }

export class Away {
  /** The copies of what the guest's machine spawned, by number. */
  private readonly copies = new Map<number, Actor>()
  /** The actors the server spawned for this player that their machine has sent since. */
  private readonly heard = new Set<number>()
  /** The text each part was last set from. */
  private readonly applied = new Map<string, string>()
  /** The actors of the guest's machine that the server took out, until that machine stops sending them. */
  readonly refused = new Set<number>()

  constructor(
    /** The guest's player, by number. */
    readonly number: number,
  ) {}

  /** Sets the copies from what the guest's machine last sent (in an update). What came is checked: a guest may send anything. */
  adopt(parts: Parts) {
    const low = this.number * MACHINE
    // Taken out by the server since: refused from now on.
    for (const [o, a] of this.copies) {
      if (!a.removed) continue
      this.forget(o)
      if (parts.has(`k${o}`)) this.refused.add(o)
    }
    for (const o of this.refused) if (!parts.has(`k${o}`)) this.refused.delete(o)
    const seen: [number, Track][] = []
    for (const [name, text] of parts) {
      if (name.charCodeAt(0) !== 107) continue
      const o = Number(name.slice(1))
      if (!Number.isSafeInteger(o) || this.refused.has(o)) continue
      let a = actorNumbered(o)
      if (o >= low && o < low + MACHINE) {
        a ??= this.make(o, text, parts)
        if (!a || trackOf(a).lives !== this.number) continue
        this.copies.set(o, a)
      } else if (a && trackOf(a).lives === this.number) this.heard.add(o)
      else continue
      const k = trackOf(a)
      this.dress(k, text)
      seen.push([o, k])
    }
    // No longer sent: their machine removed it.
    for (const [o, a] of this.copies) {
      if (parts.has(`k${o}`)) continue
      removeCopy(a)
      this.forget(o)
    }
    for (const o of this.heard) {
      if (parts.has(`k${o}`)) continue
      const a = actorNumbered(o)
      if (a && trackOf(a).lives === this.number) removeCopy(a)
      this.heard.delete(o)
      this.applied.delete(`s${o}`)
    }
    const now = currentUpdate()
    for (const [o, k] of seen) {
      try {
        const at = JSON.parse(parts.get(`a${o}`) ?? 'null') as number[] | null
        if (Array.isArray(at) && Number.isFinite(at[0]) && Number.isFinite(at[1])) {
          putCopy(k, at[0], at[1], at[4] === 1 || Math.abs(at[0] - k.x) > FAR || Math.abs(at[1] - k.y) > FAR)
          const clock = Number.isFinite(at[2]) ? at[2] : 0
          k.running = at[3] === 1
          k.ranAt = now
          k.ran = k.running ? clock + now : clock
        }
        const text = parts.get(`s${o}`)
        if (text === undefined || this.applied.get(`s${o}`) === text) continue
        this.applied.set(`s${o}`, text)
        setFieldsFrom(k.actor, JSON.parse(text), k, decoding)
      } catch {
        // Not what this game's own code sends: that part is passed over.
      }
    }
  }

  /** The player left: what lived on their machine goes with them. */
  clear() {
    for (const a of this.copies.values()) removeCopy(a)
    for (const o of this.heard) {
      const a = actorNumbered(o)
      if (a && trackOf(a).lives === this.number) removeCopy(a)
    }
    this.copies.clear()
    this.heard.clear()
    this.applied.clear()
    this.refused.clear()
  }

  private forget(o: number) {
    this.copies.delete(o)
    this.applied.delete(`s${o}`)
  }

  private make(o: number, kind: string, parts: Parts): Actor | null {
    try {
      const [name] = JSON.parse(kind) as [string]
      const Type = actorClasses().get(String(name))
      if (!Type) return null
      const fields = JSON.parse(parts.get(`s${o}`) ?? '{}') as Record<string, unknown>
      const at = JSON.parse(parts.get(`a${o}`) ?? '[0,0]') as number[]
      const values: Record<string, unknown> = {}
      for (const d of schemaOf(Type).declarations) {
        if (!(d.name in fields)) continue
        const v = valueFrom(fields[d.name], decoding)
        if (d.kind === 'link') values[d.name] = v instanceof Actor ? v.id : null
        else if (v !== undefined) values[d.name] = v
      }
      // (Never under an id of the server's own: a placed actor is found by it.)
      const a = makeReplica(Type, o, null, Number(at[0]) || 0, Number(at[1]) || 0, values, this.number)
      learnClasses(a)
      return a
    } catch {
      return null
    }
  }

  /** Gives a copy what its kind says beside its class: its layer, its box, whose it is (this player's, or nobody's). */
  private dress(k: Track, text: string) {
    try {
      const [, , layer, box, player] = JSON.parse(text) as [string, string | null, number, number[] | 0, number]
      const b = k.box
      const same = box ? b !== null && b.x === box[0] && b.y === box[1] && b.width === box[2] && b.height === box[3] && b.slot === box[4] : b === null
      if (Number.isInteger(layer) && (k.layer !== layer || !same)) {
        k.layer = layer
        if (!same) k.box = box ? new Box(box[0], box[1], box[2], box[3], box[4]) : null
        relistTrack(k)
      }
      const whose = player === this.number ? playerNumbered(player) : null
      if (k.player !== whose) setActorPlayer(k, whose)
    } catch {
      // As above.
    }
  }
}
