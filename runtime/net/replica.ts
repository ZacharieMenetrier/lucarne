// A guest's copy of the world, around the actors that live on its own machine.
//
// The server sends each player the part of the world they see (snapshot.ts). Their machine
// builds a copy of it: a real actor for each actor sent, of the same class, with the same
// fields, built without `create()` and running no script (the machine it lives on runs them).
// `draw()` and `ui()` then run here, on the copy, as they do on the server for its own player.
//
// The copies are shown a little in the past, on a steady clock (playout.ts): they move
// smoothly from one snapshot to the next, however unevenly the snapshots arrive.
//
// This player's own actors are not copies. The server spawns one for the player
// (`spawn(Hero, { player })`) and sends it as it was then; this machine builds it from that,
// once, runs its `create()`, and from then on it lives here: its scripts run in this
// machine's own updates (net.ts), at once, and what it spawns lives here too. Nothing is
// guessed and nothing is put right: the server is told what they are, and shows the others.
// The server may take one out: it is then no longer sent (or is named among the refused), and
// is removed here.
//
// What a script here writes on a copy is undone at the next snapshot shown: a copy is changed
// by asking the machine it lives on (ask.ts).

import { leadCamera } from '../camera'
import { Box } from '../collision'
import { paintPicture } from '../frame'
import { inPhase } from '../phase'
import { pictureOf, recordPictures, type Drawn, type Picture } from '../pictures'
import { localId, localPlayer, playerNumbered, showPlayers } from '../players'
import { isAllFrozen, setAllFrozen } from '../scripts'
import { gameService, rebuildServices, serviceNamed, serviceNames } from '../services'
import { currentUpdate } from '../time'
import { Actor, actorClasses, actorNumbered, adoptActor, createAdopted, localTracks, makeReplica, noteStep, relistTrack, removeCopy, schemaOf, setActorPlayer, showWorld, sweepRemoved, trackOf, type Track } from '../world'
import { learnClasses, setFieldsFrom, valueFrom, type Decoding } from './state'
import type { Parts } from './wire'

/** A snapshot as a guest holds it. */
export interface Snap {
  /** Its number among the snapshots sent (they are acknowledged by it). */
  seq: number
  /** The server's update it shows. */
  tick: number
  /** Which game of the server's it is: another after each `game.restart()`. */
  epoch: number
  parts: Parts
  /** The actors in it that live on this machine (the ones the server spawned for its player), by number. */
  mine: Set<number>
}

/** The actors of a snapshot that live on a player's machine: those whose kind says so. */
export function ownedIn(parts: Parts, player: number): Set<number> {
  const out = new Set<number>()
  const mark = `,${player}]`
  for (const [name, text] of parts) {
    // The machine is the last of six: looked for as text first, most actors are the server's.
    if (name.charCodeAt(0) !== 107 || !text.endsWith(mark)) continue
    if ((JSON.parse(text) as unknown[])[5] === player) out.add(Number(name.slice(1)))
  }
  return out
}

/** Something shown further than this from where it was last shown is there at once, not on the way: a teleport, in game pixels. */
const SNAP = 48

interface Shown {
  x: number
  y: number
  fx: number
  fy: number
  frame: number
}

export class Replica {
  /** The copies, by number. */
  private readonly copies = new Map<number, Actor>()
  private readonly kinds = new Map<number, string>()
  /** The text each part was last set from: one that reads the same is not set again. */
  private readonly applied = new Map<string, string>()
  /** Actors live here: their scripts may have written on any copy, so every part is set again. */
  private touched = false
  /** The actors made ahead of the others' snapshot (see `summon`), until it has them. */
  private readonly early = new Set<number>()
  /** While the copy is being built: what it is built from. */
  private building: { latest: Snap; present: number; summoning: Set<number> } | null = null
  /**
   * Where each copy is, as last read from its part, and where it is shown from: the place the
   * snapshot shown before (`seq` tells them apart) had it.
   */
  private readonly places = new Map<number, { text: string; x: number; y: number; clock: number; running: boolean; jumped: boolean; seq: number; fx: number; fy: number; sx?: number; sy?: number }>()
  private epoch = -1
  /** The actors the server spawned for this player that were built here: never twice. */
  private readonly made = new Set<number>()
  /** Where the camera was last shown, while it follows an actor that lives here. */
  private lastCamera: Shown | null = null
  /** What is painted, and in it what lives here: shown by this machine's own clock. */
  picture: Picture | null = null
  private own: { d: Drawn; x: number; y: number; fx: number; fy: number }[] = []
  private camera = { x: 0, y: 0, fx: 0, fy: 0 }
  private leads = false

  private readonly decoding: Decoding = {
    actor: (order) => {
      const a = this.copies.get(order)
      if (a && !a.removed) return a
      const own = actorNumbered(order)
      return own && trackOf(own).lives === this.number ? own : this.summon(order)
    },
  }

  constructor(
    /** This machine's player, by number. */
    readonly number: number,
  ) {}

  /**
   * Makes the copy show `shown`, but for what only `latest` has yet (an actor the server just
   * spawned for this player, the services, the camera), and records the picture of it.
   */
  build(shown: Snap, latest: Snap) {
    try {
      inPhase('update', () => this.rebuild(shown.epoch === latest.epoch ? shown : latest, latest))
    } finally {
      this.building = null
    }
    const p = localPlayer()
    if (!p) return
    const g = gameService()
    recordPictures([p], g?.draw ? () => g.draw!() : undefined, g?.ui ? () => g.ui!() : undefined)
    const pic = (this.picture = pictureOf(p))
    this.own = []
    if (!pic) return
    for (const d of pic.actors) {
      const a = actorNumbered(d.order)
      if (a && trackOf(a).lives === this.number) this.own.push({ d, x: d.x, y: d.y, fx: d.fx, fy: d.fy })
    }
    this.camera = { ...pic.camera }
  }

  /**
   * Paints the picture: the copies `alpha` of the way between the two snapshots shown, what
   * lives here, and the camera after it, `mine` of the way between this machine's last two
   * updates.
   */
  paint(alpha: number, mine: number) {
    const pic = this.picture
    if (!pic) return
    for (const o of this.own) {
      o.d.x = o.d.fx = o.fx + (o.x - o.fx) * mine
      o.d.y = o.d.fy = o.fy + (o.y - o.fy) * mine
    }
    if (this.leads) {
      const c = this.camera
      pic.camera.x = pic.camera.fx = c.fx + (c.x - c.fx) * mine
      pic.camera.y = pic.camera.fy = c.fy + (c.y - c.fy) * mine
    }
    paintPicture(pic, alpha)
  }

  private rebuild(shown: Snap, latest: Snap) {
    if (latest.epoch !== this.epoch) {
      this.clear()
      this.epoch = latest.epoch
    }
    // This machine's own clock (net.ts keeps it near the server's).
    const present = currentUpdate()
    this.building = { latest, present, summoning: new Set() }

    // The players, the maps.
    const list = JSON.parse(latest.parts.get('P') ?? '[]') as [number, string, string][]
    // (The others' ids are names the server made up; this machine's own is its own.)
    showPlayers(list.map(([number, id]) => ({ number, id: number === this.number ? localId() : id })), this.number)
    for (const [number, , language] of list) {
      const q = playerNumbered(number)
      try {
        if (q && q.language !== language) q.language = language as never
      } catch {
        // A language this copy of the game does not have: theirs stays as their device says.
      }
    }
    const cells = new Map<string, string>()
    for (const [name, text] of shown.parts) if (name.charCodeAt(0) === 99) cells.set(name.slice(1), text)
    showWorld(shown.parts.get('W') ?? latest.parts.get('W') ?? '', cells)

    // Every actor sent that lives elsewhere has its copy.
    const seen = new Map<number, Snap>()
    const fresh = new Set<number>()
    for (const name of shown.parts.keys()) {
      if (name.charCodeAt(0) !== 107) continue
      const o = Number(name.slice(1))
      if (!latest.mine.has(o) && !shown.mine.has(o)) seen.set(o, shown)
    }
    for (const o of this.early) {
      if (seen.has(o) || !latest.parts.has(`k${o}`) || latest.mine.has(o)) this.early.delete(o)
      else seen.set(o, latest)
    }
    for (const [o, a] of this.copies) {
      if (seen.has(o)) continue
      removeCopy(a)
      this.forget(o)
    }
    for (const [o, from] of seen) if (this.place(o, from)) fresh.add(o)

    // What the server took out of this machine's own.
    for (const o of this.made) {
      if (latest.mine.has(o)) continue
      this.made.delete(o)
      this.takeOut(o)
    }
    const refused = latest.parts.get('R')
    if (refused) for (const o of JSON.parse(refused) as number[]) this.takeOut(o)
    sweepRemoved()

    // The actors the server spawned for this player: built here once, and theirs to run.
    // Before any field is read, so that one naming them (a service's list) finds them.
    for (const o of latest.mine) if (!this.made.has(o)) this.adopt(o, latest)

    // Where each is, then what each holds: once all are there, the ones a field names are found.
    const all = this.touched
    for (const [o, from] of seen) {
      const a = this.copies.get(o)
      if (!a) continue
      const k = trackOf(a)
      this.locate(o, k, from, fresh.has(o), present)
    }
    for (const [o, from] of seen) {
      const a = this.copies.get(o)
      const text = from.parts.get(`s${o}`)
      if (!a || text === undefined || (!all && !fresh.has(o) && this.applied.get(`s${o}`) === text)) continue
      this.applied.set(`s${o}`, text)
      setFieldsFrom(a, JSON.parse(text), trackOf(a), this.decoding)
    }
    for (const [name, text] of latest.parts) {
      if (name.charCodeAt(0) !== 118 || (!all && this.applied.get(name) === text)) continue
      const s = serviceNamed(name.slice(1))
      if (!s) continue
      this.applied.set(name, text)
      setFieldsFrom(s, JSON.parse(text), null, this.decoding)
    }
    const frozen = latest.parts.get('G') === '1'
    if (frozen !== isAllFrozen()) {
      setAllFrozen(frozen)
      for (const k of localTracks()) k.settle()
    }

    this.touched = localTracks().length > 0

    const p = localPlayer()
    if (!p) return
    // The camera as the server has it; led from there when it follows an actor that lives here.
    const c = p.camera
    const cam = JSON.parse(latest.parts.get('C') ?? '[0,0,0,0,1,0,0,-1,0,null,0,0]') as [number, number, number, number, number, number, number, number, number, string | null, number, number]
    c.x = cam[0]
    c.y = cam[1]
    c.fromX = cam[2]
    c.fromY = cam[3]
    c.jumped = cam[4] === 1
    c.offset = { x: cam[5], y: cam[6] }
    c.target = this.decoding.actor(cam[7])
    c.inMap = cam[9]
    const target = c.target ? trackOf(c.target) : null
    this.leads = target !== null && target.lives === this.number
    if (target && this.leads) {
      leadCamera(c, cam[8] === 1, target.x - (cam[10] ?? target.x), target.y - (cam[11] ?? target.y))
      const s = (this.lastCamera = this.step(this.lastCamera, c.x, c.y, present, c.jumped || target.jumpedAt === present))
      c.fromX = s.fx
      c.fromY = s.fy
      c.jumped = s.fx === s.x && s.fy === s.y
    } else this.lastCamera = null
  }

  /** Where the camera is shown from, to (x, y): where it was last shown, unless that is too far. */
  private step(was: Shown | null, x: number, y: number, frame: number, jumped: boolean): Shown {
    if (!was || jumped) return { x, y, fx: x, fy: y, frame }
    // The same update of this machine as the last time (only the copies moved): from where that one started.
    const fx = was.frame === frame ? was.fx : was.x
    const fy = was.frame === frame ? was.fy : was.y
    if (Math.abs(x - fx) > SNAP || Math.abs(y - fy) > SNAP) return { x, y, fx: x, fy: y, frame }
    return { x, y, fx, fy, frame }
  }

  /** Removes an actor that lives here, as the server said. */
  private takeOut(o: number) {
    const a = actorNumbered(o)
    if (a && trackOf(a).lives === this.number) removeCopy(a)
  }

  /** Builds an actor the server spawned for this player, as it was when spawned, and runs its `create()`: it lives here. */
  private adopt(o: number, from: Snap) {
    this.made.add(o)
    const [name, id, layer, box] = JSON.parse(from.parts.get(`k${o}`)!) as [string, string | null, number, number[] | 0]
    const Type = actorClasses().get(name)
    if (!Type) return
    const fields = JSON.parse(from.parts.get(`s${o}`) ?? '{}') as Record<string, unknown>
    const at = JSON.parse(from.parts.get(`a${o}`) ?? '[0,0]') as number[]
    const a = adoptActor(Type, o, id, at[0], at[1], this.valuesOf(Type, fields), localPlayer())
    const k = trackOf(a)
    k.layer = layer
    k.box = box ? new Box(box[0], box[1], box[2], box[3], box[4]) : null
    relistTrack(k)
    learnClasses(a)
    setFieldsFrom(a, fields, k, this.decoding)
    createAdopted(a)
  }

  /** What an actor's header declares, from the fields sent: what it is built with. */
  private valuesOf(Type: typeof Actor, fields: Record<string, unknown>): Record<string, unknown> {
    const values: Record<string, unknown> = {}
    for (const d of schemaOf(Type).declarations) {
      if (!(d.name in fields)) continue
      const v = valueFrom(fields[d.name], this.decoding)
      if (d.kind === 'link') values[d.name] = v instanceof Actor ? v.id : null
      else if (v !== undefined) values[d.name] = v
    }
    return values
  }

  /** Puts copy `o` where `from` has it, shown from where the snapshot shown before had it. */
  private locate(o: number, k: Track, from: Snap, fresh: boolean, present: number) {
    const at = from.parts.get(`a${o}`)
    if (at === undefined) return
    let w = this.places.get(o)
    if (!w || w.text !== at) {
      const [x, y, clock, running, jumped] = JSON.parse(at) as number[]
      w = { text: at, x, y, clock, running: running === 1, jumped: jumped === 1, seq: -1, fx: x, fy: y, sx: w?.x, sy: w?.y }
      this.places.set(o, w)
    }
    if (w.seq !== from.seq) {
      // Another snapshot is shown: it moves there from where the last one shown had it,
      // however many were lost or passed over in between. Too far, it is there at once.
      const far = w.sx === undefined || w.sy === undefined || Math.abs(w.x - w.sx) > SNAP || Math.abs(w.y - w.sy) > SNAP
      w.fx = fresh || w.jumped || far ? w.x : w.sx!
      w.fy = fresh || w.jumped || far ? w.y : w.sy!
      w.seq = from.seq
    }
    w.sx = w.x
    w.sy = w.y
    if (k.x !== w.x || k.y !== w.y) {
      k.x = w.x
      k.y = w.y
      relistTrack(k)
    }
    k.running = w.running
    k.ranAt = present
    k.ran = k.running ? w.clock + present : w.clock
    if (w.fx !== w.x || w.fy !== w.y) {
      k.fromX = w.fx
      k.fromY = w.fy
      k.movedAt = present
      k.jumpedAt = -1
      noteStep(Math.max(Math.abs(w.x - w.fx), Math.abs(w.y - w.fy)))
    } else k.movedAt = -1
  }

  /**
   * An actor the latest snapshot names (a service's field, the camera) that the snapshot shown
   * does not have yet: it was just created. It is made at once, as the latest has it, so that
   * no field reads null for an actor that is there; the snapshot shown catches up with it a
   * moment later.
   */
  private summon(o: number): Actor | null {
    const b = this.building
    if (!b || !b.latest.parts.has(`k${o}`) || b.latest.mine.has(o) || b.summoning.has(o)) return null
    b.summoning.add(o)
    this.place(o, b.latest)
    const a = this.copies.get(o)
    if (!a) return null
    this.early.add(o)
    const k = trackOf(a)
    this.locate(o, k, b.latest, true, b.present)
    const text = b.latest.parts.get(`s${o}`)
    if (text !== undefined) {
      this.applied.set(`s${o}`, text)
      setFieldsFrom(a, JSON.parse(text), k, this.decoding)
    }
    return a
  }

  /** Makes sure actor `o` has its copy, as `from` says its kind is. Returns whether it was made anew. */
  private place(o: number, from: Snap): boolean {
    const text = from.parts.get(`k${o}`)!
    const had = this.copies.get(o)
    if (had && !had.removed && this.kinds.get(o) === text) return false
    if (had) {
      removeCopy(had)
      this.forget(o)
    }
    const [name, id, , , , lives] = JSON.parse(text) as [string, string | null, number, number[] | 0, number, number]
    const Type = actorClasses().get(name)
    if (!Type) return false
    const fields = JSON.parse(from.parts.get(`s${o}`) ?? '{}') as Record<string, unknown>
    const at = JSON.parse(from.parts.get(`a${o}`) ?? '[0,0]') as number[]
    const a = makeReplica(Type, o, id, at[0], at[1], this.valuesOf(Type, fields), lives)
    const k = trackOf(a)
    this.dress(k, text)
    learnClasses(a)
    this.copies.set(o, a)
    this.kinds.set(o, text)
    return true
  }

  /** Gives a copy what its kind says beside its class: its layer, its box, whose it is. */
  private dress(k: Track, text: string) {
    const [, , layer, box, player] = JSON.parse(text) as [string, string | null, number, number[] | 0, number]
    k.layer = layer
    k.box = box ? new Box(box[0], box[1], box[2], box[3], box[4]) : null
    relistTrack(k)
    setActorPlayer(k, player ? playerNumbered(player) : null)
  }

  private forget(o: number) {
    this.copies.delete(o)
    this.kinds.delete(o)
    this.places.delete(o)
    this.applied.delete(`s${o}`)
  }

  /** Another game of the server's (it started again): nothing of the copy stays, nor of what lived here. */
  private clear() {
    for (const a of this.copies.values()) removeCopy(a)
    for (const k of localTracks()) removeCopy(k.actor)
    sweepRemoved()
    this.copies.clear()
    this.kinds.clear()
    this.applied.clear()
    this.places.clear()
    this.early.clear()
    this.made.clear()
    this.lastCamera = null
    this.touched = false
    rebuildServices()
    for (const name of serviceNames()) learnClasses(serviceNamed(name)!)
  }
}
