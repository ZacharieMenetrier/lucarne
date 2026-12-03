// The world: the game's actors, the camera, and the order in which they update and draw.
//
//   export default class Hero extends Actor {          // actors/hero.ts
//     speed = 1.25                                     // a variable (see values.ts)
//     create() { camera.follow(this) }                 // once its values are set
//     update() { this.move(input.x * this.speed, 0) }  // 60 times per second
//     draw() { screen.sprite(sprite('hero'), 0, 0) }   // around itself: (0, 0) is where it is
//   }
//
// Actors are created with `spawn(Hero, { x: 100, y: 80 })`, or placed on a map. Either way
// the engine creates it with its code's defaults, sets the values the map (or `spawn`)
// gives it, then calls `create()`.
//
// Actors update 60 times per second, in the order they were created. Displays refresh at
// other rates (120 Hz, 144 Hz…), so each displayed frame draws every actor between where it
// was before its last update and where it is now: motion is smooth on any display, and the
// game's code never sees it. An actor that `place`s itself, or was just created, is drawn
// where it is, with no in-between.
//
// A map also places sprites, with no code (see "Placed sprites" below): drawn among the
// actors by `y`, and solid by the box drawn on them.

import { collide, type Box, type Rects } from './collision'
import { game } from './game'
import { Grid, type Listed } from './grid'
import { drawMaps, mapAt, maybeMap, placedSprites, placements, solidsIn, turnedAround, type Turn } from './maps'
import { attachScreen, beginActors, beginDraw, beginGround, drawPlacedSprite, endDraw, reachOf, setOrigin, screen, screenScale } from './screen'
import { resetScripts, setRunning } from './scripts'
import { findSprite, type Sprite } from './sprites'
import { beginUpdate, currentUpdate, endUpdate } from './time'
import { checkValues, isNowhere, variablesOf, type Place, type Variable } from './values'

/** Where the engine keeps its own state on each actor (a symbol: games never see it). */
const track = Symbol('lucarne')

interface Track extends Listed {
  /** The actor this is the state of (the grid lists tracks). */
  readonly actor: Actor
  /** Creation order: updates follow it, it breaks ties in the depth order, and queries keep it. */
  order: number
  /** Its position and box, behind `x`, `y` and `box`: setting one keeps the grid up to date. */
  x: number
  y: number
  box: Readonly<Box> | null
  /** In the world (spawned, not removed): listed in the grid. Probes never are. */
  inWorld: boolean
  /** Where the actor was before the update it last moved in (see "Motion"). */
  fromX: number
  fromY: number
  /** The update it last moved in: drawn between (fromX, fromY) and where it is, in that one. */
  movedAt: number
  /** The update it was created or placed in: drawn where it is, without in-between, until the next. */
  jumpedAt: number
  removed: boolean
  /** Where it is shown on the frame being drawn: its depth. */
  shownY: number
  /** The last frame it was drawn on (see `drawWorld`). */
  drawnAt: number
}

let actors: Actor[] = []
let created = 0

// --- Placed sprites -----------------------------------------------------------
//
// A table, a tree, a bookshelf: a sprite placed on a map, with no code. Everything it is
// belongs to its art, as a tile's does: its picture, its origin (where it stands) and its
// box, drawn on the sprite. Like a tile, the map may turn it (mirrored, quarter turns),
// around its origin: its box turns with it. It is drawn among the actors, by `y` (the hero walks behind the
// bookshelf and in front of it), and its box is a wall, like a solid tile's: the actors stop
// against it. It is not an actor: it has no `update`, no values, and `find`, `actorsIn` and
// `lucarne.actors()` never see it. Something the game reads or changes (a chest that opens)
// is an actor, with its code.
//
// Placed sprites never move: each is listed once on its own grid, over its frame (which
// holds its box and its shadow), and found there to draw and to stop moves.

/** A sprite placed on a map, in the world. */
interface Scenery extends Listed {
  readonly sprite: Sprite
  /** Where its origin is, in game pixels. */
  readonly x: number
  readonly y: number
  /** How it is turned around its origin. */
  readonly turn: Turn
  /** Its box in the world, or null when none is drawn on the sprite. */
  readonly wall: { x: number; y: number; width: number; height: number } | null
  /** Its place in depth: placed sprites go behind the actors at the same `y` (see `byDepth`). */
  readonly order: number
  /** Where it is shown on the frame being drawn: its `y`, as it never moves. */
  readonly shownY: number
}

let scenery: Scenery[] = []
const sceneryGrid = new Grid<Scenery>()
/** The actors of each class (of that class itself, not of the ones extending it), in creation
 * order: `find` looks in these, not through every actor. */
let byClass = new Map<Function, Actor[]>()
/** For each class `find` was asked for, the classes in the world that are it or extend it. */
let kindsOf = new Map<Function, Function[]>()

// --- What is drawn ----------------------------------------------------------
//
// A frame draws the actors near the screen, not every actor of the world: with thousands
// spread over many maps, running every `draw()` took most of a frame. Near means within how
// far any actor has drawn from its feet (`reach`, learned as they draw), plus how far an actor
// moved in the last update (it is drawn between there and where it is). The grid finds them.
//
// An actor far away may start drawing something larger (a beam reaching across the screen):
// so every actor is also drawn once in a while, in turn (RENEW_FRAMES), whatever its place,
// and the first frame of a world draws them all. Drawn off the screen, nothing reaches the
// canvas (screen.ts): it only teaches the engine how far that actor reaches.

/** Every actor is drawn at least once in this many frames (half a second at 60 Hz). */
const RENEW_FRAMES = 30
/** How far from its feet any actor has drawn, or has its box, in game pixels. */
let reach = 0
/** How far an actor moved in the last update, at most, in game pixels. */
let lastStep = 0
/** Frames drawn since the world was emptied (0: none yet, every actor is drawn). */
let frames = 0
/** Where the turn of actors drawn wherever they are is. */
let turn = 0
/** What is drawn on a frame (actors and placed sprites), and what the grids found near the
 * screen (kept, not to allocate). */
const drawn: (Track | Scenery)[] = []
const nearScreen: Track[] = []
const sceneryOnScreen: Scenery[] = []
/** Where every actor of the world is: what moves and `actorsIn` look in. */
const grid = new Grid<Track>()

// --- Motion -----------------------------------------------------------------
//
// A frame shows each actor between where it was before the last update and where it is.
// Most actors of a large world stand still (trees, coins, the ones a script holds), so
// where an actor was is noted when it first moves in an update, not for every actor at the
// start of each one: an update costs what its moving actors do. An actor that has not moved
// in the last update is drawn where it is.
//
// `movedAt` and `jumpedAt` count updates as time.ts does (`currentUpdate`). An update starts
// before the scripts it wakes (`startUpdate`), so a script that moves an actor (a cutscene)
// or places it (a door) does it in that update: drawn on the way, or jumping, with the camera,
// exactly as when the actor does it in its own `update()`.

/** The actors that moved in this update (each once): how far they went sets `lastStep`. */
const moved: Track[] = []

/** Notes where an actor is, before it moves, the first time it moves in this update. */
function moving(k: Track) {
  const now = currentUpdate()
  if (k.movedAt === now || !k.inWorld) return
  k.movedAt = now
  k.fromX = k.x
  k.fromY = k.y
  moved.push(k)
}

/**
 * Lists an actor in the grid where it is now: over its box, or at its feet without one.
 * Called whenever its position or its box changes; cheap when it stays in the same cells.
 */
function relist(k: Track) {
  if (!k.inWorld) return
  const b = k.box
  if (b) grid.set(k, k.x + b.x, k.y + b.y, k.x + b.x + b.width, k.y + b.y + b.height)
  else grid.set(k, k.x, k.y, k.x, k.y)
}
let anyRemoved = false
/** The classes of the actors removed in this update: only their lists are filtered. */
const removedClasses = new Set<Function>()

/**
 * How the actor being constructed is made: by `spawn`, into the world, or by `probe`, to
 * read its code's defaults and leave the world as it is. Null: by `new`, which is refused.
 */
let constructing: 'world' | 'probe' | null = null

/**
 * Something in the game's world. Extend it, and create one with `spawn`.
 *
 * - `create()` runs once, when its values are set: what a constructor would do.
 * - `update()` runs 60 times per second, for every actor, in the order they were created.
 *   An actor created during an update gets its first update on the next one.
 * - `draw()` draws the actor around itself: (0, 0) is its position, where a sprite drawn
 *   at (0, 0) puts its origin pixel. Actors are drawn from the top of the world down (by
 *   `y`), so the lower one is in front.
 *
 * An actor that has nothing to draw (a clock, a spawner) only has an `update()`. The UI is
 * not an actor's: the game draws it, in its `ui()` (see game.ts).
 */
export class Actor {
  /** @internal */
  [track]: Track

  // x, y and box are accessors (defined after the class): setting one keeps the grid up
  // to date. Declared as properties, so that a class may give them defaults as fields.

  /** Position in the world, in game pixels (fractions are fine). */
  declare x: number
  declare y: number
  /**
   * Its box: `{ x, y, width, height }` in game pixels, (x, y) its top left relative to the
   * actor's position. Walls stop it, and so do the boxes of other actors. Null (the
   * default): it goes through everything, and nothing bumps into it. The code gives it one,
   * usually a sprite's, drawn on the sprite with the Box tool: `box = sprite('hero').box`.
   * It may change as the game runs (a hero crouching), for this actor alone, by setting a
   * new one: the box is frozen, so that the engine always knows where it is.
   */
  declare box: Readonly<Box> | null

  /**
   * Not called by the game: `spawn` creates actors. A constructor runs before the values
   * set on the map, which would make them lie to it; `create()` runs after them.
   */
  constructor() {
    if (!constructing) {
      throw new Error(`Actors are created with spawn(${new.target.name}, { x, y }), not with new.`)
    }
    const k: Track = {
      actor: this,
      x: 0,
      y: 0,
      box: null,
      inWorld: constructing === 'world',
      cells: null,
      seen: 0,
      fromX: 0,
      fromY: 0,
      movedAt: -1,
      jumpedAt: currentUpdate(),
      removed: false,
      order: 0,
      shownY: 0,
      drawnAt: 0,
    }
    this[track] = k
    if (k.inWorld) {
      k.order = created++
      actors.push(this)
      const list = byClass.get(new.target)
      if (list) list.push(this)
      else {
        byClass.set(new.target, [this])
        // A class new to the world: the classes found for `find` may have one more.
        kindsOf = new Map()
      }
      relist(k)
    }
  }

  /** Called once, when the actor is created and its values are set. */
  create(): void {}

  /** Called 60 times per second. */
  update(): void {}

  /** Draws the actor, around (0, 0). Only draws: changes nothing in the game. */
  draw(): void {}

  /**
   * Moves by (dx, dy), drawn smoothly between its two positions. An actor with a `box`
   * slides along walls and other actors' boxes, and around the corners it only clips.
   * Returns whether it went the whole way (false: something stopped it, to turn around for
   * instance).
   */
  move(dx: number, dy: number): boolean {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error(`${nameOf(this)}.move(${dx}, ${dy}): a move is two numbers.`)
    const box = this.box
    if (!box) {
      this.x += dx
      this.y += dy
      return true
    }
    const k = this[track]
    mover = this
    const to = collide(k.x, k.y, box, dx, dy, walls)
    mover = null
    // Both at once: listed in the grid once.
    moving(k)
    k.x = to.x
    k.y = to.y
    relist(k)
    return to.whole
  }

  /**
   * Moves straight to (x, y), with no in-between: a teleport, a door to another room.
   * Walls do not stop it (and an actor placed inside a wall can walk out of it).
   */
  place(x: number, y: number) {
    checkPosition(this, 'x', x)
    checkPosition(this, 'y', y)
    this.x = x
    this.y = y
    this[track].jumpedAt = currentUpdate()
  }

  /** Takes the actor out of the world, at the end of the current update. */
  remove() {
    const k = this[track]
    if (k.removed) return
    k.removed = true
    k.inWorld = false
    grid.set(k, null)
    removedClasses.add(this.constructor)
    anyRemoved = true
  }

  /** Was it removed from the world? */
  get removed() {
    return this[track].removed
  }
}

Object.defineProperties(Actor.prototype, {
  x: {
    get(this: Actor) {
      return this[track].x
    },
    set(this: Actor, v: number) {
      checkPosition(this, 'x', v)
      const k = this[track]
      moving(k)
      k.x = v
      relist(k)
    },
  },
  y: {
    get(this: Actor) {
      return this[track].y
    },
    set(this: Actor, v: number) {
      checkPosition(this, 'y', v)
      const k = this[track]
      moving(k)
      k.y = v
      relist(k)
    },
  },
  box: {
    get(this: Actor) {
      return this[track].box
    },
    set(this: Actor, v: Box | null) {
      if (v) checkBox(this, v)
      const k = this[track]
      k.box = v ? Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height }) : null
      // The grid lists an actor by its box: so far from its feet, it is still found to draw.
      if (v) reach = Math.max(reach, Math.abs(v.x), Math.abs(v.y), Math.abs(v.x + v.width), Math.abs(v.y + v.height))
      relist(k)
    },
  },
})

// A position or a box that is no number (NaN, from a division by zero) would take the actor
// out of the grid without a word: no wall would stop it, no query find it, and it would be
// drawn only now and then. So it stops the game, saying where.

function checkPosition(actor: Actor, name: 'x' | 'y', v: unknown) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${nameOf(actor)}.${name} = ${String(v)}: a position is a number.`)
}

function checkBox(actor: Actor, b: Box) {
  const ok = [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n)) && b.width >= 0 && b.height >= 0
  if (!ok) throw new Error(`${nameOf(actor)}.box = ${JSON.stringify(b)}: a box is { x, y, width, height }, numbers, its size not below 0.`)
}

/** An actor's name, for an error: its file's, or its class's. */
function nameOf(actor: Actor) {
  return actorName(actor.constructor) ?? actor.constructor.name
}

/** A class of actors: created by `spawn`, never with `new`. */
export type ActorType<T extends Actor = Actor> = new () => T

/** What `spawn` can set on an actor: its position, its box, and its class's own fields. */
export type Values<T extends Actor> = Partial<Omit<T, keyof Actor>> & { x?: number; y?: number; box?: Box | null }

/**
 * Creates an actor in the world: its code's defaults, then `values`, then its `create()`.
 * Returns it.
 *
 *   spawn(Villager, { x: 40, y: 96, lines: ['Nice weather.'] })
 */
export function spawn<T extends Actor>(Type: ActorType<T>, values?: Values<T>): T {
  const actor = construct(Type, 'world')
  if (values) Object.assign(actor, values)
  nowhereToNull(actor, Type)
  const k = actor[track]
  k.shownY = k.y
  actor.create()
  return actor
}

function construct<T extends Actor>(Type: ActorType<T>, how: 'world' | 'probe'): T {
  const before = constructing
  constructing = how
  let actor: T
  try {
    actor = new Type()
  } finally {
    constructing = before
  }
  // A class that gives `x`, `y` or `box` a default as a field makes it its own property,
  // hiding the engine's accessor: the value goes through the accessor instead. Deleting a
  // property puts the object in V8's slower mode (as redefining it would): measured, about
  // 10% on an update of 5,000 boxed actors in a crowd, and nothing visible elsewhere. Without
  // an accessor the engine could miss a box changed by another actor, so it stays.
  for (const name of ['x', 'y', 'box'] as const) {
    if (!Object.hasOwn(actor, name)) continue
    const v = (actor as unknown as Record<string, unknown>)[name]
    delete (actor as unknown as Record<string, unknown>)[name]
    ;(actor as unknown as Record<string, unknown>)[name] = v
  }
  return actor
}

// --- Actor classes ----------------------------------------------------------
//
// An actor is actors/<name>.ts, exporting its class: its behavior, and each variable's
// default. The name is the file's: maps place an actor by it, with its own values. game.js
// registers the classes before the game's other code runs. Reuse goes through `extends`.

/** The classes of actors/*.ts, by name, and the other way round. */
let classes = new Map<string, ActorType>()
let names = new WeakMap<Function, string>()
/** Worked out on first use: a class's variables. */
let variablesCache = new WeakMap<Function, Variable[]>()

/** Called by `loadGame`, before the game's code runs: no class of an earlier run stays. */
export function resetActorClasses() {
  classes = new Map()
  names = new WeakMap()
  variablesCache = new WeakMap()
  placesCache = new WeakMap()
}

/**
 * Called by game.js (see server/build.mjs) with the default export of each actors/*.ts,
 * by file name, before the game's other code runs.
 */
export function registerActors(found: Record<string, unknown>) {
  for (const [name, Type] of Object.entries(found)) {
    if (typeof Type !== 'function' || !(Type.prototype instanceof Actor)) {
      throw new Error(`actors/${name}.ts must end with \`export default class … extends Actor\` (or a class extending one).`)
    }
    classes.set(name, Type as ActorType)
    names.set(Type, name)
  }
}

/** The classes of actors/*.ts, by name: what maps place. */
export function actorClasses(): ReadonlyMap<string, ActorType> {
  return classes
}

/** The name of a class's file (actors/<name>.ts), or null for a class defined in code/. */
export function actorName(Type: Function): string | null {
  return names.get(Type) ?? null
}

/**
 * Creates an actor outside the world, with its code's defaults only: to read its variables,
 * or for the editor to draw it.
 */
export function probe<T extends Actor>(Type: ActorType<T>): T {
  return construct(Type, 'probe')
}

/** Worked out on first use: the names of a class's place variables. */
let placesCache = new WeakMap<Function, string[]>()

/**
 * A place variable left as the code declared it (`place()`) leads nowhere: the game sees
 * null. The mark `place()` returns is only for telling place variables from other fields.
 */
function nowhereToNull(actor: Actor, Type: ActorType) {
  let names = placesCache.get(Type)
  if (!names) {
    names = actorVariables(Type).filter((v) => v.kind === 'place').map((v) => v.name)
    placesCache.set(Type, names)
  }
  const fields = actor as unknown as Record<string, unknown>
  for (const name of names) if (isNowhere(fields[name])) fields[name] = null
}

/** A class's variables, with its code's defaults (see values.ts). */
export function actorVariables(Type: ActorType): Variable[] {
  let v = variablesCache.get(Type)
  if (!v) {
    v = variablesOf(probe(Type))
    variablesCache.set(Type, v)
  }
  return v
}

/**
 * Creates every actor placed on the maps, map by map, with its values from the map, and puts
 * the sprites the maps place in the world. Called once the game's code has run, before
 * `start()`: the actors code/main.ts spawns at its top level come first. A map that sets what
 * a class does not declare, or places an actor with no actors/<name>.ts or a sprite with no
 * sprites/<name>.png, is an error to fix, rather than a value or a thing silently missing.
 */
export function placeActors() {
  placeSprites()
  for (const p of placements()) {
    const Type = classes.get(p.actor)
    if (!Type) {
      const known = [...classes.keys()].join(', ') || 'none'
      throw new Error(`maps/${p.map}.json places a ${p.actor}, but there is no actors/${p.actor}.ts (the actors: ${known}).`)
    }
    const variables = actorVariables(Type)
    const values = checkValues(p.values, variables, `maps/${p.map}.json`, p.actor)
    // A place is kept from its map's top left, as placed actors are: the game has it in the world.
    for (const v of variables) {
      const at = values[v.name] as Place | null | undefined
      if (v.kind !== 'place' || !at) continue
      const m = maybeMap(at.map)
      if (!m) throw new Error(`maps/${p.map}.json: "${v.name}" of the ${p.actor} at (${p.x}, ${p.y}) leads to the map "${at.map}", and there is no maps/${at.map}.json. Set it again in the editor.`)
      values[v.name] = { map: at.map, x: m.x + at.x, y: m.y + at.y }
    }
    spawn(Type, { ...values, x: p.x, y: p.y } as Values<Actor>)
  }
}

/** Puts the sprites the maps place in the world: before the actors, so that their walls
 * are there from the first `create()`. */
function placeSprites() {
  scenery = []
  sceneryGrid.clear()
  const list = placedSprites()
  list.forEach((p, i) => {
    const s = findSprite(p.sprite)
    if (!s) throw new Error(`maps/${p.map}.json places the sprite "${p.sprite}", but there is no sprites/${p.sprite}.png.`)
    const b = s.box && turnedAround(s.box, p.turn)
    const item: Scenery = {
      sprite: s,
      x: p.x,
      y: p.y,
      turn: p.turn,
      wall: b && b.width > 0 && b.height > 0 ? { x: p.x + b.x, y: p.y + b.y, width: b.width, height: b.height } : null,
      // Negative, in the maps' order: behind every actor at the same y, and among themselves
      // in the same order on every display.
      order: i - list.length,
      shownY: p.y,
      cells: null,
      seen: 0,
    }
    scenery.push(item)
    const f = turnedAround({ x: -s.origin.x, y: -s.origin.y, width: s.width, height: s.height }, p.turn)
    sceneryGrid.set(item, p.x + f.x, p.y + f.y, p.x + f.x + f.width, p.y + f.y + f.height)
  })
}

/** The placed sprites the grid found near a move (kept, not to allocate). */
const sceneryNearMove: Scenery[] = []

/** The actor moving (its own box is not a wall to it). */
let mover: Actor | null = null

/**
 * The walls of a move: the solid tiles, everything outside the maps, the boxes of the
 * sprites placed on the maps, and every other actor's box. All bodies are solid to each other, with no option: an actor that should
 * be walked through (a coin, a trigger) has no box. Only the actors near the move are
 * looked at (see grid.ts).
 */
function walls(left: number, top: number, right: number, bottom: number, out: Rects) {
  solidsIn(left, top, right, bottom, out)
  if (scenery.length) {
    sceneryNearMove.length = 0
    for (const s of sceneryGrid.near(left, top, right, bottom, sceneryNearMove)) {
      const w = s.wall
      if (!w || w.x > right || w.x + w.width < left || w.y > bottom || w.y + w.height < top) continue
      out.add(w.x, w.y, w.width, w.height)
    }
  }
  nearMove.length = 0
  for (const k of grid.near(left, top, right, bottom, nearMove)) {
    const b = k.box
    if (!b || k.actor === mover) continue
    const x = k.x + b.x
    const y = k.y + b.y
    if (x > right || x + b.width < left || y > bottom || y + b.height < top) continue
    out.add(x, y, b.width, b.height)
  }
}

/** The actors the grid found near a move (kept, not to allocate). */
const nearMove: Track[] = []

let target: Actor | null = null
let cameraFromX = 0
let cameraFromY = 0
let cameraJumped = true
/** The map the followed actor is in: the camera stays inside it. */
let cameraMap: string | null = null

/**
 * What part of the world the screen shows: (x, y) is the world position at the top left
 * of the screen. It stays at (0, 0) unless the game moves it or makes it follow an actor.
 */
export const camera = {
  x: 0,
  y: 0,
  /**
   * Keeps an actor in the middle of the screen (or stops following, with null). The camera
   * moves after every actor has updated, so it always shows where the actor ended up.
   *
   * It stays inside the map the actor is in, stopping at its edges. When the actor goes
   * into another map, the camera snaps to it at once: maps are never smaller than the
   * screen, so the maps around the one shown never appear.
   */
  follow(actor: Actor | null) {
    target = actor
    cameraJumped = true
    centerOn(actor)
  },
}

/** Centers the camera on an actor, inside its map. Returns whether it changed map. */
function centerOn(actor: Actor | null) {
  if (!actor) return false
  camera.x = actor.x - screen.width / 2
  camera.y = actor.y - screen.height / 2
  const m = mapAt(actor.x, actor.y)
  if (m) {
    camera.x = within(camera.x, m.x, m.x + m.width - screen.width)
    camera.y = within(camera.y, m.y, m.y + m.height - screen.height)
  }
  const changed = (m?.name ?? null) !== cameraMap
  cameraMap = m?.name ?? null
  return changed
}

/** Between lo and hi; lo when the map is smaller than the screen (a hand-edited file). */
function within(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(v, Math.max(lo, hi)))
}

/**
 * Draws one actor by itself on a canvas, one canvas pixel per game pixel, its position at
 * (x, y): the editor's picture of an actor. Draws nothing else, and leaves the screen
 * detached.
 */
export function drawActorOn(actor: Actor, canvas: HTMLCanvasElement | OffscreenCanvas, x: number, y: number) {
  attachScreen(canvas)
  beginDraw('world')
  try {
    setOrigin(x, y)
    actor.draw()
  } finally {
    endDraw()
    attachScreen(null)
  }
}

/** Empties the world: called by `loadGame`, before a game's code runs. */
export function resetWorld() {
  actors = []
  byClass = new Map()
  kindsOf = new Map()
  grid.clear()
  scenery = []
  sceneryGrid.clear()
  reach = 0
  lastStep = 0
  frames = 0
  turn = 0
  drawn.length = 0
  moved.length = 0
  created = 0
  anyRemoved = false
  removedClasses.clear()
  target = null
  cameraMap = null
  camera.x = 0
  camera.y = 0
  cameraJumped = true
  game.paused = false
  game.darkness = 0
  resetScripts()
}

/** The map the camera stays in (the followed actor's), or null. */
export function cameraMapName(): string | null {
  return cameraMap
}

/** The actors in the world, in creation order. */
export function worldActors(): readonly Actor[] {
  return actors
}

/**
 * The first actor of that class in the world (of a class that extends it too), in creation
 * order, or null: to read the hero from anywhere, the game's `ui()` among them.
 *
 *   const hero = find(Hero)
 */
export function find<T extends Actor>(Type: abstract new () => T): T | null {
  let kinds = kindsOf.get(Type)
  if (!kinds) {
    kinds = [...byClass.keys()].filter((c) => c === Type || c.prototype instanceof Type)
    kindsOf.set(Type, kinds)
  }
  let first: Actor | null = null
  for (const c of kinds) {
    for (const t of byClass.get(c)!) {
      if (t[track].removed) continue
      if (!first || t[track].order < first[track].order) first = t
      break
    }
  }
  return first as T | null
}

/** A rectangle of the world, in game pixels: (x, y) its top left. */
export interface Area {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The actors in a part of the world, in creation order: the ones whose box overlaps it,
 * and the ones without a box whose feet are in it. With a class, only actors of that class
 * (or of a class that extends it). Edges that only touch do not count.
 *
 *   // what stands just in front of the hero, facing east
 *   const ahead = actorsIn({ x: this.x + 6, y: this.y - 4, width: 8, height: 8 })
 *
 * The engine looks only near the area, however many actors the world holds.
 */
export function actorsIn(area: Area): Actor[]
export function actorsIn<T extends Actor>(area: Area, Type: abstract new () => T): T[]
export function actorsIn(area: Area, Type?: abstract new () => Actor): Actor[] {
  const l = area.x
  const t = area.y
  const r = area.x + area.width
  const b = area.y + area.height
  const out: Actor[] = []
  for (const k of grid.near(l, t, r, b)) {
    if (Type && !(k.actor instanceof Type)) continue
    const box = k.box
    const inside = box
      ? k.x + box.x < r && k.x + box.x + box.width > l && k.y + box.y < b && k.y + box.y + box.height > t
      : k.x >= l && k.x < r && k.y >= t && k.y < b
    if (inside) out.push(k.actor)
  }
  // In creation order, whatever the grid's: the same answer on every display.
  if (out.length > 1) out.sort((p, q) => p[track].order - q[track].order)
  return out
}

/**
 * Starts an update, before the scripts it wakes (see scripts.ts): what moves from here on,
 * scripts included, moves in this update. `updateWorld` ends it.
 *
 *   startUpdate(); await wakeScripts(); updateWorld()   // one update, as the runner makes it
 */
export function startUpdate() {
  beginUpdate()
  moved.length = 0
  cameraFromX = camera.x
  cameraFromY = camera.y
  cameraJumped = false
}

/**
 * The world's part of the update `startUpdate` started: every actor updates, then the
 * camera follows. Ends the update. Returns whether the world ran (`game.paused` did not
 * stop it).
 */
export function updateWorld(): boolean {
  const updates = currentUpdate()
  const paused = game.paused
  if (!paused) {
    // Actors created during this update wait for the next one.
    const count = actors.length
    try {
      for (let i = 0; i < count; i++) {
        const t = actors[i]
        if (t[track].removed) continue
        // A script the actor starts is its own (see `lucarne.scripts()`).
        setRunning(t.constructor)
        t.update()
      }
    } finally {
      setRunning('game')
    }
    if (target && !target[track].removed) {
      if (centerOn(target) || target[track].jumpedAt === updates) cameraJumped = true
    }
  }
  // How far the actors moved: the frames drawn until the next update show them on the way.
  lastStep = 0
  for (const k of moved) {
    if (k.removed || k.jumpedAt === updates) continue
    lastStep = Math.max(lastStep, Math.abs(k.x - k.fromX), Math.abs(k.y - k.fromY))
  }
  if (anyRemoved) {
    actors = actors.filter((t) => !t[track].removed)
    for (const c of removedClasses) {
      const list = byClass.get(c)
      if (list) byClass.set(c, list.filter((t) => !t[track].removed))
    }
    removedClasses.clear()
    if (target?.[track].removed) target = null
    anyRemoved = false
  }
  endUpdate(!paused)
  return !paused
}


/**
 * Draws the world on the screen, `alpha` (0 to 1) of the way between the update before
 * and the last one: first `background` (the game's own draw, through the camera), then the
 * maps, then the actors from the top of the world down, then the maps' tiles that go over
 * them (a door frame, see maps.ts), then `ui` (the game's UI, on the screen itself). The
 * background and the maps under the actors are the ground, where shadows fall (see
 * shade.ts).
 *
 * Positions are rounded to display pixels only once, relative to the camera: an actor the
 * camera follows stays perfectly still on screen while the world scrolls behind it.
 */
export function drawWorld(alpha: number, background?: () => void, ui?: () => void) {
  const scale = screenScale()
  const camX = cameraJumped ? camera.x : lerp(cameraFromX, camera.x, alpha)
  const camY = cameraJumped ? camera.y : lerp(cameraFromY, camera.y, alpha)
  beginDraw('world', game.darkness)
  try {
    beginGround()
    setOrigin(Math.round(-camX * scale), Math.round(-camY * scale))
    background?.()
    drawMaps(camX, camY, screen.width, screen.height)

    beginActors()
    for (const d of toDraw(camX, camY, alpha)) {
      if ('sprite' in d) {
        setOrigin(Math.round((d.x - camX) * scale), Math.round((d.y - camY) * scale))
        drawPlacedSprite(d.sprite, 0, 0, d.turn)
        continue
      }
      const t = d.actor
      const p = shown(t, alpha)
      setOrigin(Math.round((p.x - camX) * scale), Math.round((p.y - camY) * scale))
      const r = reachOf(() => t.draw())
      if (r > reach) reach = r
    }
    setOrigin(Math.round(-camX * scale), Math.round(-camY * scale))
    drawMaps(camX, camY, screen.width, screen.height, true)

    beginDraw('ui')
    setOrigin(0, 0)
    ui?.()
  } finally {
    endDraw()
  }
}

/**
 * What to draw on this frame, from the back to the front: the actors (see "What is drawn")
 * and the placed sprites on the screen.
 */
function toDraw(camX: number, camY: number, alpha: number): (Track | Scenery)[] {
  const frame = ++frames
  drawn.length = 0
  if (frame === 1) {
    for (const t of actors) if (!t[track].removed) drawn.push(t[track])
  } else {
    const m = reach + lastStep + 1
    nearScreen.length = 0
    grid.near(camX - m, camY - m, camX + screen.width + m, camY + screen.height + m, nearScreen)
    for (const k of nearScreen) {
      k.drawnAt = frame
      drawn.push(k)
    }
    const n = actors.length
    const count = Math.min(n, Math.ceil(n / RENEW_FRAMES))
    for (let i = 0; i < count; i++) {
      const t = actors[(turn + i) % n]
      const k = t[track]
      if (k.removed || k.drawnAt === frame) continue
      k.drawnAt = frame
      drawn.push(k)
    }
    turn = n ? (turn + count) % n : 0
  }
  for (const d of drawn) (d as Track).shownY = shown((d as Track).actor, alpha).y
  // The placed sprites: listed over their frames, so the ones the grid finds are the ones
  // on screen (give or take a cell).
  if (scenery.length) {
    sceneryOnScreen.length = 0
    for (const s of sceneryGrid.near(camX, camY, camX + screen.width, camY + screen.height, sceneryOnScreen)) drawn.push(s)
  }
  drawn.sort(byDepth)
  return drawn
}

/** By `y`, then by creation order: the lower one in front, a placed sprite behind an actor at
 * the same `y`. */
function byDepth(a: Track | Scenery, b: Track | Scenery) {
  return a.shownY - b.shownY || a.order - b.order
}

const point = { x: 0, y: 0 }

/** Where an actor is shown on this frame (the same object every time: read it at once). */
function shown(t: Actor, alpha: number) {
  const k = t[track]
  const updates = currentUpdate()
  const between = k.movedAt === updates && k.jumpedAt !== updates
  point.x = between ? lerp(k.fromX, k.x, alpha) : k.x
  point.y = between ? lerp(k.fromY, k.y, alpha) : k.y
  return point
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}
