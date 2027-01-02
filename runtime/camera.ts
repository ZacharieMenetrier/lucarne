// The cameras: what part of the world each player's screen shows, following an actor inside its
// map. Player 1's is the game's `camera`; the others come and go with their players (players.ts).
//
// In an update (engine.ts), `startCameras` notes where each one was, for the frames drawn on the
// way, and `followCameras` moves it once every script has run.

import { mapAt } from './maps'
import { blame, inPhase } from './phase'
import { screen } from './screen'
import { Signal } from './scripts'
import { currentUpdate } from './time'
import { nameOf, trackOf, type Actor } from './world'

/** A point of the world, as a camera's follow function gives it. */
export interface Point {
  x: number
  y: number
}

/**
 * What part of the world a player's screen shows: (x, y) is the world position at the top
 * left of the screen. It stays at (0, 0) unless the game moves it or makes it follow an actor.
 * Each player has one (`player.camera`); `camera` is player 1's.
 */
export class Camera {
  x = 0
  y = 0
  /**
   * Moves the picture of the world, in pixels, after the camera followed and stopped at its
   * map's edges: a shake, a jolt, a sway. It may show past the map's edge, and only the world
   * moves (`ui()` stays). `x` and `y` keep where the camera looks.
   *
   *   camera.offset = { x: Math.round(Math.sin(time.ticks * 2.3) * shake), y: 0 }
   */
  offset: Point = { x: 0, y: 0 }
  /** @internal The actor it follows. */
  target: Actor | null = null
  /** @internal Where to look instead of at its actor, read after every script (see `follow`). */
  aim: (() => Point) | null = null
  /** @internal Where it was before the last update (see "Motion"). */
  fromX = 0
  /** @internal */
  fromY = 0
  /** @internal Whether it jumped in the last update: drawn where it is, not between. */
  jumped = true
  /** @internal The map the followed actor is in: the camera stays inside it. */
  inMap: string | null = null
  /** @internal The map it was in at the end of the last update (see `moved`). */
  lastMap: string | null = null
  /** @internal */
  movedSignal = new Signal()

  /**
   * The name of the map the camera is in: the map of the actor it follows, so the room the
   * player is in. Null when it follows nothing, or its actor is outside every map.
   */
  get map(): string | null {
    return this.inMap
  }

  /** Emitted when `map` changes (not when a game starts): the player went into another room. */
  get moved(): Signal {
    return this.movedSignal
  }

  /**
   * Keeps an actor in the middle of the screen (or stops following, with null). The camera
   * moves after every actor has updated, so it always shows where the actor ended up.
   *
   * It stays inside the map the actor is in, stopping at its edges. When the actor goes
   * into another map, the camera snaps to it at once: maps are never smaller than the
   * screen, so the maps around the one shown never appear.
   *
   * With `look`, it keeps the point `look` gives in the middle instead, still inside the
   * actor's map: a camera that looks ahead, eases, or frames two players. `look` is called
   * after every script of the update, so it sees where every actor ended up, and only reads.
   *
   *   camera.follow(hero, () => ({ x: hero.x + hero.facing * 24, y: hero.y - 8 }))
   */
  follow(actor: Actor | null, look?: () => Point) {
    if (actor && actor.removed) throw new Error(`camera.follow(${nameOf(actor)}): it was removed.`)
    if (look !== undefined && typeof look !== 'function') throw new Error('camera.follow(actor, look): look is a function giving { x, y }, where to look.')
    this.target = actor
    this.aim = actor ? (look ?? null) : null
    this.jumped = true
    centerOn(this, actor)
  }

  /** @internal Back to (0, 0), following nothing, heard by no one. */
  reset() {
    this.x = this.y = this.fromX = this.fromY = 0
    this.offset = { x: 0, y: 0 }
    this.target = null
    this.aim = null
    this.jumped = true
    this.inMap = this.lastMap = null
    this.movedSignal = new Signal()
  }
}

/** Player 1's camera: what the screen of the machine running the game shows. */
export const camera = new Camera()
/** Every player's camera, player 1's first. */
let cameras: Camera[] = [camera]

/** @internal A camera for another player (see players.ts). */
export function addCamera(): Camera {
  const c = new Camera()
  cameras.push(c)
  return c
}

/** @internal A camera is a player's again: player 1's, on a server whose player 1 comes and goes. */
export function useCamera(c: Camera): Camera {
  if (!cameras.includes(c)) cameras.unshift(c)
  return c
}

/**
 * @internal A guest's own actor lives on its machine, ahead of what the server knows of it:
 * its camera goes where the server's logic would put it once the server knows where the actor
 * is, `(dx, dy)` from where the server had it. Without
 * a `look` that is the follow itself; with one (the server's, which only it can run), the
 * same move as the actor, inside its map.
 */
export function leadCamera(c: Camera, looks: boolean, dx: number, dy: number) {
  const actor = c.target
  if (!actor) return
  if (!looks) {
    centerOn(c, actor)
    return
  }
  c.x += dx
  c.y += dy
  const m = mapAt(actor.x, actor.y)
  if (m) {
    c.x = within(c.x, m.x, m.x + m.width - screen.width)
    c.y = within(c.y, m.y, m.y + m.height - screen.height)
  }
}

/** @internal A player left: their camera no longer follows anything. */
export function dropCamera(c: Camera) {
  cameras = cameras.filter((x) => x !== c)
  c.target = null
  c.aim = null
}

/** Where a follow function says to look: it only reads, and gives a point. */
function aimOf(aim: () => Point): Point {
  let p: Point
  try {
    p = inPhase('camera', aim)
  } catch (err) {
    throw blame(err, 'camera.follow(), its look')
  }
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new Error(`camera.follow(actor, look): look gives where to look, { x, y } in the world; it gave ${JSON.stringify(p)}.`)
  }
  return p
}

/** Where a camera shows the world: where it looks, moved by its offset. Throws for an offset that is no number. */
export function shownAt(c: Camera): Point {
  const o = c.offset
  if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) {
    throw new Error(`camera.offset is { x, y } in pixels; it is ${JSON.stringify(o)}.`)
  }
  return { x: c.x + o.x, y: c.y + o.y }
}

/**
 * Centers a camera on its actor, or where its `look` says, inside the actor's map. Returns
 * whether it changed map.
 */
function centerOn(c: Camera, actor: Actor | null) {
  if (!actor) return false
  const at = c.aim ? aimOf(c.aim) : actor
  c.x = at.x - screen.width / 2
  c.y = at.y - screen.height / 2
  const m = mapAt(actor.x, actor.y)
  if (m) {
    c.x = within(c.x, m.x, m.x + m.width - screen.width)
    c.y = within(c.y, m.y, m.y + m.height - screen.height)
  }
  const changed = (m?.name ?? null) !== c.inMap
  c.inMap = m?.name ?? null
  return changed
}

/** Between lo and hi; lo when the map is smaller than the screen (a hand-edited file). */
function within(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(v, Math.max(lo, hi)))
}

/** An update starts: what moves from here on moves in it. */
export function startCameras() {
  for (const c of cameras) {
    c.fromX = c.x
    c.fromY = c.y
    c.jumped = false
  }
}

/** Every script of the update has run: each camera follows its actor, and says when it went into another map (`camera.moved`). */
export function followCameras() {
  for (const c of cameras) {
    if (c.target?.removed) c.target = null
    if (c.target && (centerOn(c, c.target) || trackOf(c.target).jumpedAt === currentUpdate())) c.jumped = true
    if (c.inMap !== c.lastMap) {
      c.lastMap = c.inMap
      c.movedSignal.emit()
    }
  }
}

/** The game has started (its first frame is next): `camera.moved` counts from here. */
export function settleCameras() {
  for (const c of cameras) c.lastMap = c.inMap
}

/** Only player 1's camera is left, at (0, 0): called by `loadGame`, before a game's code runs. */
export function resetCameras() {
  camera.reset()
  cameras = [camera]
}
