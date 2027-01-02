// What the server sends a player after each update: the part of the world they see, as named
// pieces of text (see wire.ts, which sends only the ones that changed).
//
//   k<n>      actor n's kind: its class, id, layer, box, player and the machine it lives on
//   a<n>      where it is, where it was, and its clock
//   s<n>      its fields (see state.ts)
//   v<name>   a service's fields
//   P         the players: number, id, language
//   C         this player's camera
//   G         the game: frozen or not
//   W         which maps are in the world
//   c<cell>   a cell the game changed, that their camera sees
//   R         the actors of their own machine that the server took out (away.ts)
//
// An actor is numbered by the machine that spawned it (world.ts, `MACHINE`). A player is sent
// the actors near their camera and the ones those and the services name in their fields (a
// hero's target, the game's boss), so that the copies find each other: never the whole world.
// What lives on their own machine is not sent back to them, but for the actors the server
// spawned for them, sent as they were when spawned: their machine builds them from that, runs
// them from then on, and sends the same parts for them the other way (`localParts`).

import { shownAt } from '../camera'
import { editedCells, worldText } from '../maps'
import { players, type Player } from '../players'
import { screen } from '../screen'
import { isAllFrozen } from '../scripts'
import { serviceNamed, serviceNames } from '../services'
import { currentUpdate } from '../time'
import { MACHINE, actorName, actorNumbered, drawMargin, localTracks, sentAwayTracks, trackOf, tracksNear, type Track } from '../world'
import { fieldsText } from './state'
import type { Parts } from './wire'

/** How far around a player's screen actors are sent, at least, in game pixels: they are there before they come into view. */
const AROUND = 48
/** How far the actors named in fields are followed: an actor's target, and what that one names. */
const NAMED_DEPTH = 2

interface Entry {
  kind: string
  at: string
  state: string
  names: number[]
}

/** What was made for this update already: every player near an actor is sent the same text. */
let madeAt = -1
let made = new Map<number, Entry>()
let shared: Parts = new Map()
let sharedNames: number[] = []

/** What each actor the server spawned for a player was when spawned: what their machine builds it from. */
let births = new Map<number, Entry>()

function entryOf(k: Track): Entry {
  let e = made.get(k.order)
  if (e) return e
  e = describe(k)
  made.set(k.order, e)
  return e
}

function describe(k: Track): Entry {
  const name = actorName(k.type)
  if (!name) throw new Error(`${k.label()} cannot be sent to the players online: its class is in code/. An actor players see is a file of actors/ (actors/${k.type.name.toLowerCase()}.ts).`)
  const b = k.box
  const now = currentUpdate()
  const clock = k.running ? k.ran - k.ranAt : k.ran
  const names = new Set<number>()
  return {
    kind: JSON.stringify([name, k.id, k.layer, b ? [b.x, b.y, b.width, b.height, b.slot] : 0, k.player?.here ? k.player.number : 0, k.lives]),
    // Where it is, and whether it was put there at once (`place`): never where it was before.
    // A player's machine shows it from where it last showed it, whichever snapshot that was.
    at: JSON.stringify(k.jumpedAt === now ? [k.x, k.y, clock, k.running ? 1 : 0, 1] : [k.x, k.y, clock, k.running ? 1 : 0]),
    state: fieldsText(k.actor, k.label(), names),
    names: [...names],
  }
}

/** On a guest: the actors that live on this machine, as the parts it sends the server. */
export function localParts(): Parts {
  const parts: Parts = new Map()
  for (const k of localTracks()) {
    if (k.removed) continue
    const e = describe(k)
    parts.set(`k${k.order}`, e.kind)
    parts.set(`a${k.order}`, e.at)
    parts.set(`s${k.order}`, e.state)
  }
  return parts
}

/**
 * A player's id as the other machines get it: a name that stays the same and tells nothing of
 * the id. The id is who a player is to the server (what it keeps for them is under it), and a
 * guest that knew another's could come back as them.
 */
const aliases = new Map<string, string>()
function alias(id: string): string {
  let name = aliases.get(id)
  if (name === undefined) {
    let a = 0x811c9dc5
    let b = 0x1b873593
    for (let i = 0; i < id.length; i++) {
      a = Math.imul(a ^ id.charCodeAt(i), 0x01000193)
      b = Math.imul((b ^ id.charCodeAt(i)) + i, 0x85ebca6b)
    }
    name = `p${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`
    if (aliases.size > 256) aliases.clear()
    aliases.set(id, name)
  }
  return name
}

/** The parts every player gets alike, made once per update. */
function sharedParts() {
  shared = new Map()
  const names = new Set<number>()
  shared.set('W', worldText())
  shared.set('G', isAllFrozen() ? '1' : '0')
  shared.set('P', JSON.stringify(players.map((p) => [p.number, alias(p.id), p.language])))
  for (const name of serviceNames()) shared.set(`v${name}`, fieldsText(serviceNamed(name)!, `service ${name}`, names))
  sharedNames = [...names]
}

const near: Track[] = []

/** The snapshot of the world as it is now, for one player; `refused`: see away.ts. */
export function snapshotFor(p: Player, update: number, refused: ReadonlySet<number>): Parts {
  if (madeAt !== update) {
    madeAt = update
    made = new Map()
    sharedParts()
  }
  const parts: Parts = new Map(shared)
  const c = p.camera
  const at = shownAt(c)
  const fromX = c.fromX + at.x - c.x
  const fromY = c.fromY + at.y - c.y
  const margin = Math.max(drawMargin() + 1, AROUND)
  const left = Math.min(at.x, fromX) - margin
  const top = Math.min(at.y, fromY) - margin
  const right = Math.max(at.x, fromX) + screen.width + margin
  const bottom = Math.max(at.y, fromY) + screen.height + margin
  // (With where the server has what it follows: their machine leads the camera from there when that is their own.)
  const target = c.target && !c.target.removed ? trackOf(c.target) : null
  parts.set('C', JSON.stringify([c.x, c.y, c.fromX, c.fromY, c.jumped ? 1 : 0, c.offset.x, c.offset.y, target ? target.order : -1, c.aim ? 1 : 0, c.inMap, target ? target.x : 0, target ? target.y : 0]))
  if (refused.size) parts.set('R', JSON.stringify([...refused]))

  const sent = new Set<number>()
  const queue: [Track, number][] = []
  const add = (k: Track, depth: number) => {
    if (k.removed || sent.has(k.order)) return
    sent.add(k.order)
    if (k.lives !== p.number) {
      queue.push([k, depth])
      return
    }
    // Their own: not sent back, but what the server spawned for them, as it was then.
    if (k.order >= MACHINE) return
    let e = births.get(k.order)
    if (!e) births.set(k.order, (e = describe(k)))
    parts.set(`k${k.order}`, e.kind)
    parts.set(`a${k.order}`, e.at)
    parts.set(`s${k.order}`, e.state)
  }
  near.length = 0
  for (const k of tracksNear(left, top, right, bottom, near)) add(k, 0)
  for (const k of sentAwayTracks()) if (k.lives === p.number) add(k, 0)
  if (births.size > 64) for (const o of births.keys()) if (!actorNumbered(o)) births.delete(o)
  if (c.target) add(trackOf(c.target), 0)
  const named = (n: number, depth: number) => {
    const a = actorNumbered(n)
    if (a) add(trackOf(a), depth)
  }
  for (const n of sharedNames) named(n, 1)
  for (let i = 0; i < queue.length; i++) {
    const [k, depth] = queue[i]
    const e = entryOf(k)
    parts.set(`k${k.order}`, e.kind)
    parts.set(`a${k.order}`, e.at)
    parts.set(`s${k.order}`, e.state)
    if (depth < NAMED_DEPTH) for (const n of e.names) named(n, depth + 1)
  }
  const cells = new Map<string, string>()
  editedCells(left, top, right, bottom, cells)
  for (const [cell, holds] of cells) parts.set(`c${cell}`, holds)
  return parts
}

/** Forgets what was made (a new game: actors are numbered from 0 again). */
export function resetSnapshots() {
  madeAt = -1
  made = new Map()
  births = new Map()
}
