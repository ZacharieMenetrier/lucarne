// A guest's copy of the server's world, and its guess of what its own player does.
//
// The server sends each player the part of the world they see (snapshot.ts). Their machine
// builds a copy of it: a real actor for each actor sent, of the same class, with the same
// fields, built without `create()` and running no script (the server runs them). `draw()` and
// `ui()` then run here, on the copy, as they do on the server for its own player.
//
// Two snapshots are shown at once:
//
// - the others, a little in the past, on a steady clock (playout.ts): what is not this
//   player's moves smoothly from one snapshot to the next, however unevenly they arrive;
// - this player's own actors (`actor.player`), now. They start from the latest snapshot, which
//   says which message of buttons the server had run by then, and every message since is run
//   again here, through their `control()`: the guess. So a press shows at once, and when the
//   server disagrees (another player pushed the hero), its state wins and the buttons since are
//   played again from it. This is done at every update: there is nothing to detect, a wrong
//   guess is simply gone at the next one.
//
// What a guess changes in the copy (a coin taken, a score) is put back from the snapshots
// before the next guess. What it spawns lives until then too, and is spawned again by the same
// buttons; the server's own takes its place when the snapshot holding it comes, known by which
// spawn of which message it is (`Track.born`). What it plays is heard once, at once: the server
// does not send that player those sounds.
//
// A guess never jumps: this player's actors, and the camera after them, are shown going from
// where the last guess showed them to where this one puts them, so a correction is one
// smooth step.

import { leadCamera } from '../camera'
import { Box } from '../collision'
import { paintPicture } from '../frame'
import { NO_HELD, type Held } from '../input'
import { inPhase } from '../phase'
import { pictureOf, recordPictures, type Drawn, type Picture } from '../pictures'
import { localId, localPlayer, playerNumbered, showPlayers } from '../players'
import { setAllFrozen } from '../scripts'
import { gameService, rebuildServices, serviceNamed, serviceNames } from '../services'
import { placeFor } from '../sound/hearing'
import { isQuiet, takePlayed } from '../sound/sounds'
import { setUpdate } from '../time'
import { Actor, actorClasses, controlPlayer, controlledBy, makeReplica, noteStep, relistTrack, schemaOf, setActorPlayer, showWorld, sweepRemoved, takeGhosts, trackOf, type Track } from '../world'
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
  /** The last message of buttons of this player the server had run. */
  ack: number
  /** How many of them it had run: what numbers the next ones (see `Guest.count` in net.ts). */
  count: number
  parts: Parts
  /** The actors this player controls in it, by number. */
  mine: Set<number>
}

/** The actors a player controls in a snapshot: those whose kind names them. */
export function ownedIn(parts: Parts, player: number): Set<number> {
  const out = new Set<number>()
  const mark = `,${player},`
  for (const [name, text] of parts) {
    // The player is the fifth of six: looked for as text first, most actors are nobody's.
    if (name.charCodeAt(0) !== 107 || !text.includes(mark)) continue
    if ((JSON.parse(text) as unknown[])[4] === player) out.add(Number(name.slice(1)))
  }
  return out
}

/** A message of buttons: what the player held for one update of their own machine. */
export interface Frame {
  n: number
  held: Held
  /** On the server: the update the player's screen showed the others at when it left. */
  shown?: number
}

/** The most messages of buttons played again: a second's. Past that the server is not answering, and the guess stops. */
const MOST_AHEAD = 60
/** A guess further than this from the one before is shown at once, not on the way: a teleport, in game pixels. */
const SNAP = 48

interface Shown {
  x: number
  y: number
  fx: number
  fy: number
  frame: number
}

export class Replica {
  /** The copies, by the server's number. */
  private readonly copies = new Map<number, Actor>()
  private readonly kinds = new Map<number, string>()
  /** The text each part was last set from: one that reads the same is not set again. */
  private readonly applied = new Map<string, string>()
  /** The last guess ran a `control()`: it may have changed any copy, so every part is set again. */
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
  private ghosts: Actor[] = []
  /** Where this player's actors were last shown, by number (or by which spawn they are), and the camera. */
  private last = new Map<string, Shown>()
  private lastCamera: Shown | null = null
  /** The last message of buttons whose sounds were heard. */
  private heard = 0
  /** What is painted, and in it what is this player's: shown by this machine's own clock. */
  picture: Picture | null = null
  private own: { d: Drawn; x: number; y: number; fx: number; fy: number }[] = []
  private camera = { x: 0, y: 0, fx: 0, fy: 0 }
  /** How many messages of buttons the last guess played again. */
  ahead = 0

  private readonly decoding: Decoding = {
    actor: (order) => {
      const a = this.copies.get(order)
      return a && !a.removed ? a : this.summon(order)
    },
  }

  constructor(
    /** This machine's player, by number. */
    readonly number: number,
  ) {}

  /**
   * Makes the copy show `shown` for the others and `latest` for this player's own actors, played
   * on with `frames` (their messages of buttons, oldest first), and records the picture of it.
   */
  build(shown: Snap, latest: Snap, frames: readonly Frame[]) {
    try {
      inPhase('update', () => this.rebuild(shown.epoch === latest.epoch ? shown : latest, latest, frames))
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
      const a = this.copies.get(d.order)
      const k = a ? trackOf(a) : d.order >= 1e9 ? this.ghosts.map(trackOf).find((t) => t.order === d.order) : undefined
      if (k?.player === p && k.actor.control) this.own.push({ d, x: d.x, y: d.y, fx: d.fx, fy: d.fy })
    }
    this.camera = { ...pic.camera }
  }

  /**
   * Paints the picture: the others `alpha` of the way between the two snapshots shown, this
   * player's own actors and the camera `mine` of the way between the last two guesses.
   */
  paint(alpha: number, mine: number) {
    const pic = this.picture
    if (!pic) return
    for (const o of this.own) {
      o.d.x = o.d.fx = o.fx + (o.x - o.fx) * mine
      o.d.y = o.d.fy = o.fy + (o.y - o.fy) * mine
    }
    if (this.own.length) {
      const c = this.camera
      pic.camera.x = pic.camera.fx = c.fx + (c.x - c.fx) * mine
      pic.camera.y = pic.camera.fy = c.fy + (c.y - c.fy) * mine
    }
    paintPicture(pic, alpha)
  }

  private rebuild(shown: Snap, latest: Snap, frames: readonly Frame[]) {
    if (latest.epoch !== this.epoch) {
      this.clear()
      this.epoch = latest.epoch
    }
    const todo = frames.filter((f) => f.n > latest.ack).slice(-MOST_AHEAD)
    const lastFrame = todo.length ? todo[todo.length - 1].n : latest.ack
    const present = latest.tick + todo.length
    setUpdate(present)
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

    // Every actor sent has its copy: the others' from `shown`, this player's from `latest`.
    for (const g of this.ghosts) g.remove()
    this.ghosts = []
    const seen = new Map<number, Snap>()
    const fresh = new Set<number>()
    for (const name of shown.parts.keys()) {
      if (name.charCodeAt(0) !== 107) continue
      const o = Number(name.slice(1))
      // This player's own are the latest's: one that is no longer there was removed.
      if (!latest.mine.has(o) && !shown.mine.has(o)) seen.set(o, shown)
    }
    for (const o of latest.mine) seen.set(o, latest)
    for (const o of this.early) {
      if (seen.has(o) || !latest.parts.has(`k${o}`)) this.early.delete(o)
      else seen.set(o, latest)
    }
    for (const [o, a] of this.copies) {
      if (seen.has(o)) continue
      a.remove()
      this.forget(o)
    }
    for (const [o, from] of seen) if (this.place(o, from)) fresh.add(o)
    sweepRemoved()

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
    setAllFrozen(latest.parts.get('G') === '1')

    const p = localPlayer()
    if (!p) return
    // The camera as the server has it.
    const c = p.camera
    const cam = JSON.parse(latest.parts.get('C') ?? '[0,0,0,0,1,0,0,-1,0,null]') as [number, number, number, number, number, number, number, number, number, string | null]
    c.x = cam[0]
    c.y = cam[1]
    c.fromX = cam[2]
    c.fromY = cam[3]
    c.jumped = cam[4] === 1
    c.offset = { x: cam[5], y: cam[6] }
    c.target = this.decoding.actor(cam[7])
    c.inMap = cam[9]

    // The guess: this player's buttons since the snapshot, played again.
    const mine = controlledBy(p)
    const before = frames.find((f) => f.n === latest.ack)
    p.input.feed(before?.held ?? NO_HELD)
    this.touched = false
    this.ahead = 0
    if (mine.length) {
      takePlayed()
      for (const f of todo) {
        setUpdate(latest.tick + (f.n - latest.ack))
        p.input.feed(f.held)
        controlPlayer(p, latest.count + (f.n - latest.ack))
        this.touched = true
        this.ahead++
        const played = takePlayed()
        if (f.n <= this.heard || isQuiet()) continue
        for (const e of played) {
          if (e.to && e.to !== p) continue
          const { volume, pan } = placeFor(p, e.at)
          if (volume > 0) e.sound.sound(volume, pan)
        }
      }
      if (lastFrame > this.heard) this.heard = lastFrame
      setUpdate(present)
    } else if (todo.length) p.input.feed(todo[todo.length - 1].held)
    this.ghosts = takeGhosts()
    sweepRemoved()

    // Shown from where the last guess showed them: a correction is a step, never a jump.
    const next = new Map<string, Shown>()
    for (const k of controlledBy(p)) {
      const key = k.born ?? String(k.order)
      const s = this.step(this.last.get(key), k.x, k.y, lastFrame, k.jumpedAt === present)
      next.set(key, s)
      this.show(k, s, present)
    }
    this.last = next
    const target = c.target ? trackOf(c.target) : null
    if (target && target.player === p && target.actor.control) {
      const at = JSON.parse(latest.parts.get(`a${target.order}`) ?? 'null') as number[] | null
      leadCamera(c, cam[8] === 1, at ? target.x - at[0] : 0, at ? target.y - at[1] : 0)
      const s = (this.lastCamera = this.step(this.lastCamera, c.x, c.y, lastFrame, c.jumped))
      c.fromX = s.fx
      c.fromY = s.fy
      c.jumped = s.fx === s.x && s.fy === s.y
    } else this.lastCamera = null
  }

  /** Where something of this player's is shown from, to (x, y): where it was last shown, unless that is too far. */
  private step(was: Shown | undefined | null, x: number, y: number, frame: number, jumped: boolean): Shown {
    if (!was || jumped) return { x, y, fx: x, fy: y, frame }
    // The same buttons as the last guess (only the others moved): from where that one started.
    const fx = was.frame === frame ? was.fx : was.x
    const fy = was.frame === frame ? was.fy : was.y
    if (Math.abs(x - fx) > SNAP || Math.abs(y - fy) > SNAP) return { x, y, fx: x, fy: y, frame }
    return { x, y, fx, fy, frame }
  }

  private show(k: Track, s: Shown, present: number) {
    if (s.fx === s.x && s.fy === s.y) {
      k.movedAt = -1
      return
    }
    k.fromX = s.fx
    k.fromY = s.fy
    k.movedAt = present
    k.jumpedAt = -1
    noteStep(Math.max(Math.abs(s.x - s.fx), Math.abs(s.y - s.fy)))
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
    k.ranAt = from.tick
    k.ran = k.running ? w.clock + from.tick : w.clock
    if (w.fx !== w.x || w.fy !== w.y) {
      k.fromX = w.fx
      k.fromY = w.fy
      k.movedAt = present
      k.jumpedAt = -1
      noteStep(Math.max(Math.abs(w.x - w.fx), Math.abs(w.y - w.fy)))
    } else k.movedAt = -1
  }

  /**
   * An actor the latest snapshot names (a service's field, a field of this player's own actor)
   * that the snapshot shown for the others does not have yet: it was just created. It is made
   * at once, as the latest has it, so that no field reads null for an actor that is there; the
   * others' snapshot catches up with it a moment later.
   */
  private summon(o: number): Actor | null {
    const b = this.building
    if (!b || !b.latest.parts.has(`k${o}`) || b.summoning.has(o)) return null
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
    if (had && !had.removed && this.kinds.get(o) === text) {
      // A guess may have changed what the kind says (its box, its layer, whose it is): put back.
      if (this.touched) this.dress(trackOf(had), text)
      return false
    }
    if (had) {
      had.remove()
      this.forget(o)
    }
    const [name, id, , , , born] = JSON.parse(text) as [string, string | null, number, number[] | 0, number, string | 0]
    const Type = actorClasses().get(name)
    if (!Type) return false
    const fields = JSON.parse(from.parts.get(`s${o}`) ?? '{}') as Record<string, unknown>
    const at = JSON.parse(from.parts.get(`a${o}`) ?? '[0,0]') as number[]
    const values: Record<string, unknown> = {}
    for (const d of schemaOf(Type).declarations) {
      if (!(d.name in fields)) continue
      const v = valueFrom(fields[d.name], this.decoding)
      if (d.kind === 'link') values[d.name] = v instanceof Actor ? v.id : null
      else if (v !== undefined) values[d.name] = v
    }
    const a = makeReplica(Type, o, id, at[0], at[1], values)
    const k = trackOf(a)
    k.born = born || null
    this.dress(k, text, true)
    learnClasses(a)
    this.copies.set(o, a)
    this.kinds.set(o, text)
    return true
  }

  /** Gives a copy what its kind says beside its class: its layer, its box, whose it is. */
  private dress(k: Track, text: string, fresh = false) {
    const [, , layer, box, player] = JSON.parse(text) as [string, string | null, number, number[] | 0, number]
    const b = k.box
    const same = box ? b !== null && b.x === box[0] && b.y === box[1] && b.width === box[2] && b.height === box[3] && b.slot === box[4] : b === null
    if (fresh || k.layer !== layer || !same) {
      k.layer = layer
      if (!same || fresh) k.box = box ? new Box(box[0], box[1], box[2], box[3], box[4]) : null
      relistTrack(k)
    }
    const whose = player ? playerNumbered(player) : null
    if (fresh || k.player !== whose) setActorPlayer(k, whose)
  }

  private forget(o: number) {
    this.copies.delete(o)
    this.kinds.delete(o)
    this.places.delete(o)
    this.applied.delete(`s${o}`)
  }

  /** Another game of the server's (it started again): nothing of the copy stays. */
  private clear() {
    for (const a of this.copies.values()) a.remove()
    for (const g of this.ghosts) g.remove()
    takeGhosts()
    sweepRemoved()
    this.copies.clear()
    this.kinds.clear()
    this.applied.clear()
    this.places.clear()
    this.early.clear()
    this.ghosts = []
    this.last = new Map()
    this.lastCamera = null
    this.touched = false
    rebuildServices()
    for (const name of serviceNames()) learnClasses(serviceNamed(name)!)
  }
}
