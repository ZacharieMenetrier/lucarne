// The world: the game's actors, the camera, and the order in which they are drawn.
//
//   export default class Hero extends Actor.with({ box: sprite('hero').box, speed: number(1.25) }) {
//     create() {                                       // once, in the world, its values set
//       camera.follow(this)
//       this.start(this.control())
//     }
//     *control(): Script {                             // a script: the only way to run over time
//       for (;;) {
//         this.move(input.x * this.speed, input.y * this.speed)
//         yield wait()                                 // the next update
//       }
//     }
//     draw() { screen.sprite(sprite('hero'), 0, 0) }   // around itself: (0, 0) is where it is
//   }
//
// Actors are created with `spawn(Hero, { x: 100, y: 80 })`, or placed on a map. Either way
// the engine builds it with its declared values (the header's defaults, then the map's, then
// spawn's), puts it in the world, then calls `create()`. Nothing else runs on its own: there
// is no `update()`. What an actor does over time is a script it starts.
//
// Displays refresh at other rates (120 Hz, 144 Hz…), so each displayed frame draws every
// actor between where it was before its last update and where it is now: motion is smooth on
// any display, and the game's code never sees it. An actor that `place`s itself, or was just
// created, is drawn where it is, with no in-between.
//
// A map also places sprites, with no code (see "Placed sprites" below): drawn among the
// actors by `y`, and solid by the box drawn on them.

import { collide, type Box, type Rects } from './collision'
import { Grid, type Listed } from './grid'
import { drawMaps, mapAt, maybeMap, placedSprites, placements, solidsIn, turnedAround, type Turn } from './maps'
import { blame, checkChange, currentPhase, inPhase } from './phase'
import { attachScreen, beginActors, beginDraw, beginGround, drawPlacedSprite, endDraw, reachOf, setDrawClock, setOrigin, screen, screenScale } from './screen'
import { Signal, asOwner, engineState, isAllFrozen, setAllFrozen, startScript, stopScripts, type OwnerState, type ScriptHandle, type Task } from './scripts'
import { Sprite, findSprite } from './sprites'
import { beginUpdate, currentUpdate, endUpdate, isUpdating } from './time'
import { TICK_RATE } from './game'
import { EMPTY_SCHEMA, checkValues, copyValue, extendSchema, isPlace, type Decl, type Place, type Schema } from './values'

/** Where the engine keeps its own state on each actor (a symbol: games never see it). */
const track: typeof engineState = engineState

/** The engine's state of an actor. */
class Track implements Listed, OwnerState {
  readonly kind = 'actor'
  tasks: Task[] | null = null
  /** The actor this is the state of (the grid lists tracks). */
  actor!: Actor
  /** Creation order: it breaks ties in the depth order, and queries keep it. */
  order = 0
  /** Its position and box, behind `x`, `y` and `box`: setting one keeps the grid up to date. */
  x = 0
  y = 0
  box: Readonly<Box> | null = null
  /** Its permanent id when placed on a map, null when spawned. */
  id: string | null = null
  /** In the world (not removed): listed in the grid. The editor's pictures never are. */
  inWorld = false
  cells: Listed['cells'] = null
  seen = 0
  /** Where the actor was before the update it last moved in (see "Motion"). */
  fromX = 0
  fromY = 0
  /** The update it last moved in: drawn between (fromX, fromY) and where it is, in that one. */
  movedAt = -1
  /** The update it was created or placed in: drawn where it is, without in-between, until the next. */
  jumpedAt = 0
  removed = false
  /** Where it is shown on the frame being drawn: its depth. */
  shownY = 0
  /** The last frame it was drawn on (see `drawWorld`). */
  drawnAt = 0
  /** Its own freeze (`actor.frozen`). */
  frozen = false
  /** The updates it ran until update `ranAt`, and whether it has run since (see "Freezing"). */
  ran = 0
  ranAt = 0
  running = true
  /** The update under way was counted in `ran` before it was frozen, during it. */
  countedAt = -1

  constructor(readonly type: Function) {}

  label() {
    return `${typeName(this.type)} ${this.id ?? '(spawned)'}`
  }

  /** The updates it ran, the one under way included: what its waits and animations count. */
  clock() {
    return this.running ? this.ran + currentUpdate() - this.ranAt : this.ran
  }

  /**
   * The updates it finished running: what its animations play by, as `time.ms` counts the
   * updates done (an animation's frame is where it stood when the update began).
   */
  ticks() {
    const c = this.clock()
    if (!isUpdating()) return c
    const now = currentUpdate()
    return (this.running ? this.ranAt < now : this.countedAt === now) ? c - 1 : c
  }

  /** Its clock goes on from now with the freeze as it is now (`frozen` or `game.frozen` changed). */
  settle() {
    if (this.running && this.ranAt < currentUpdate() && isUpdating()) this.countedAt = currentUpdate()
    this.ran = this.clock()
    this.ranAt = currentUpdate()
    this.running = !this.frozen && !isAllFrozen()
  }
}

// --- Freezing ----------------------------------------------------------------
//
// A frozen actor (`actor.frozen`, or every actor with `game.frozen`) stands still in time: its
// scripts are skipped, keeping their place, its waits do not count the updates it spends
// frozen, and its animations hold their frame. It is still in the world: drawn, solid, found
// by queries, and a service (or another actor) can still move it. Services are never frozen.
//
// Each actor counts the updates it ran. Counting them for every actor at every update would
// cost what the whole world does; so the count is kept from the last change of freeze
// (`ran` at update `ranAt`) and read from there (`clock`): nothing is done while nothing
// changes.

/**
 * Freezes every actor, or lets them run again (`game.frozen`), including the actors created
 * meanwhile. An actor runs when neither its own `frozen` nor `game.frozen` is set: turning
 * `game.frozen` off leaves each actor's own as it was.
 */
export function freezeGame(on: boolean) {
  checkChange('setting game.frozen')
  if (typeof on !== 'boolean') throw new Error(`game.frozen = ${String(on)}: it is true or false.`)
  if (on === isAllFrozen()) return
  const now = currentUpdate()
  for (const a of actors) {
    const k = a[track]
    if (k.running && k.ranAt < now && isUpdating()) k.countedAt = now
    k.ran = k.clock()
    k.ranAt = now
  }
  setAllFrozen(on)
  for (const a of actors) {
    const k = a[track]
    k.running = !k.frozen && !on
  }
}

/** Is `game.frozen` on? */
export function gameFrozen() {
  return isAllFrozen()
}

let actors: Actor[] = []
let created = 0
/** The placed actors in the world, by id: what links and `byId` read. */
let ids = new Map<string, Actor>()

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

/** Declared for TypeScript only: the values an actor's header declares, for `spawn`'s values. */
declare const declared: unique symbol

/** The values a header declares, as the actor has them. */
export type ValuesOf<S> = {
  -readonly [K in keyof S as K extends 'box' ? never : K]: S[K] extends Decl<infer T> ? T : S[K] extends Sprite ? Sprite : never
}

/** A class's schema, kept on the class by `Actor.with` (inherited like any static). */
const SCHEMA = Symbol('lucarne.schema')

/** What `new` builds: set by the engine just before, taken by the `Actor` constructor. */
interface Making {
  track: Track
  x: number
  y: number
  /** Every declared value, as the actor gets it; a link's is the target's id. */
  values: Record<string, unknown>
  /** The editor's picture: never in the world, links read null. */
  picture: boolean
}
let making: Making | null = null

/**
 * Something in the game's world, with a position that means something. Extend it, declare
 * what the editor may set in its header (`Actor.with({ … })`), place it on maps or `spawn` it.
 *
 * - `create()` runs once, in the world, with its values set: what a constructor would do.
 * - `draw()` draws the actor around itself: (0, 0) is its position, where a sprite drawn at
 *   (0, 0) puts its origin pixel. Actors are drawn from the top of the world down (by `y`), so
 *   the lower one is in front. Without `draw()` an actor draws nothing.
 * - What it does over time is a script: `this.start(this.patrol())`.
 *
 * The UI is not an actor's: the game draws it, in `services/game.ts`'s `ui()`.
 */
export class Actor {
  /** @internal */
  declare readonly [track]: Track
  /** Only for TypeScript: what its header declares (see `spawn`). Never set. */
  declare readonly [declared]?: {}
  /** Actors have no update(): start a script in create() (a loop with yield wait() runs every update). */
  declare update?: never

  /** @internal */
  static [SCHEMA]: Schema = EMPTY_SCHEMA

  /**
   * A class with these declarations added: what the editor can set on each placed actor, and
   * `spawn` on each spawned one. Extend it: `class Guard extends Actor.with({ speed: number(1) })`.
   * `box` is the engine's box (not editable); every other key is a declaration made with
   * `number()`, `text()`, `flag()`, `lines()`, `place()`, `oneOf()`, `link()`, or a sprite.
   */
  static with<C extends abstract new (...a: any) => Actor, const S extends Record<string, Decl<unknown> | Sprite | Readonly<Box> | null>>(
    this: C,
    header: S,
  ): C & (abstract new (...a: any) => InstanceType<C> & ValuesOf<S> & { readonly [declared]?: ValuesOf<S> }) {
    const parent = this as unknown as typeof Actor
    const schema = extendSchema(parent[SCHEMA], header as Record<string, unknown>, parent.name || 'Actor')
    const Declared = class extends parent {}
    Object.defineProperty(Declared, 'name', { value: '' })
    ;(Declared as unknown as typeof Actor)[SCHEMA] = schema
    return Declared as never
  }

  /**
   * Not called by the game: `spawn` creates actors, and maps place them. The engine sets the
   * position and every declared value here, before the class's own fields, which see them.
   */
  constructor() {
    const m = making
    if (!m) throw new Error(`never new: spawn(${new.target.name}, values) or place it on a map.`)
    making = null
    const k = m.track
    k.actor = this
    Object.defineProperty(this, track, { value: k })
    k.x = m.x
    k.y = m.y
    k.box = schemaOf(new.target).box
    for (const d of schemaOf(new.target).declarations) {
      const v = m.values[d.name]
      if (d.kind === 'link') defineLink(this, d.name, m.picture ? null : (v as string | null))
      else (this as unknown as Record<string, unknown>)[d.name] = v
    }
  }

  /** Called once, in the world, when its values are set. Scripts start here. */
  create?(): void

  /** Draws the actor, around (0, 0). Only draws: changes nothing in the game. */
  draw?(): void

  /** Position in the world, in game pixels (fractions are fine). */
  get x(): number {
    return this[track].x
  }
  set x(v: number) {
    checkChange('setting x')
    checkPosition(this, 'x', v)
    const k = this[track]
    moving(k)
    k.x = v
    relist(k)
  }

  get y(): number {
    return this[track].y
  }
  set y(v: number) {
    checkChange('setting y')
    checkPosition(this, 'y', v)
    const k = this[track]
    moving(k)
    k.y = v
    relist(k)
  }

  /**
   * Its box: `{ x, y, width, height }` in game pixels, (x, y) its top left relative to the
   * actor's position. Walls stop it, and so do the boxes of other actors. Null: it goes
   * through everything, and nothing bumps into it. Its header gives it one, usually a
   * sprite's: `Actor.with({ box: sprite('hero').box })`. It may change as the game runs (a hero
   * crouching), for this actor alone, by setting a new one: the box is frozen, so that the
   * engine always knows where it is.
   */
  get box(): Readonly<Box> | null {
    return this[track].box
  }
  set box(v: Box | null) {
    checkChange('setting box')
    if (v) checkBox(this, v)
    const k = this[track]
    k.box = v ? Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height }) : null
    // The grid lists an actor by its box: so far from its feet, it is still found to draw.
    if (v) reach = Math.max(reach, Math.abs(v.x), Math.abs(v.y), Math.abs(v.x + v.width), Math.abs(v.y + v.height))
    relist(k)
  }

  /** Its permanent id when placed on a map (the same after `game.restart()`), null when spawned. */
  get id(): string | null {
    return this[track].id
  }

  /** The name of the map under its feet now, or null outside every map. */
  get map(): string | null {
    const k = this[track]
    return mapAt(k.x, k.y)?.name ?? null
  }

  /** Was it removed from the world? */
  get removed(): boolean {
    return this[track].removed
  }

  /**
   * Frozen, it stands still in time: its scripts don't run (they keep their place), its waits
   * don't count, its animations hold their frame. It is still drawn and solid, and a service
   * can still move it. `game.frozen` freezes every actor at once; this one stays frozen while
   * its own is set, whatever `game.frozen` does.
   */
  get frozen(): boolean {
    return this[track].frozen
  }
  set frozen(v: boolean) {
    checkChange('setting frozen')
    if (typeof v !== 'boolean') throw new Error(`${nameOf(this)}.frozen = ${String(v)}: it is true or false.`)
    const k = this[track]
    if (k.frozen === v) return
    k.frozen = v
    k.settle()
  }

  /**
   * Starts a script owned by this actor: it runs now, until its first `yield`. Removing the
   * actor stops it. `this.start(this.patrol())`, with the ().
   */
  start(script: Generator<unknown, unknown, unknown>): ScriptHandle {
    checkLive(this)
    return startScript(this[track], script)
  }

  /**
   * Moves by (dx, dy), drawn smoothly between its two positions. An actor with a `box`
   * slides along walls and other actors' boxes, and around the corners it only clips.
   * Returns whether it went the whole way (false: something stopped it, to turn around for
   * instance).
   */
  move(dx: number, dy: number): boolean {
    checkLive(this)
    checkChange('move()')
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error(`${nameOf(this)}.move(${dx}, ${dy}): a move is two numbers.`)
    const k = this[track]
    const box = k.box
    if (!box) {
      moving(k)
      k.x += dx
      k.y += dy
      relist(k)
      return true
    }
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
    checkLive(this)
    checkChange('place()')
    checkPosition(this, 'x', x)
    checkPosition(this, 'y', y)
    const k = this[track]
    moving(k)
    k.x = x
    k.y = y
    relist(k)
    k.jumpedAt = currentUpdate()
  }

  /**
   * Takes the actor out of the world, now: it leaves every query, its scripts stop (their
   * finally blocks run before this returns), and it is no longer drawn. Called by its own
   * script, that script ends here too, as `return` would. Again: nothing happens.
   */
  remove(): void {
    const k = this[track]
    if (k.removed) return
    checkChange('remove()')
    k.removed = true
    k.inWorld = false
    grid.set(k, null)
    removedClasses.add(this.constructor)
    anyRemoved = true
    if (k.id !== null && ids.get(k.id) === this) ids.delete(k.id)
    if (target === this) target = null
    stopScripts(k)
  }

  /**
   * The actors whose box overlaps this one's (its feet when it has none), in creation order,
   * itself left out. With a class, only those of that class (or extending it). Whoever moves
   * does the checking: `for (const coin of this.touching(Coin)) coin.collect()`.
   */
  touching<T extends Actor = Actor>(Type?: abstract new (...a: any) => T): T[] {
    checkLive(this)
    const k = this[track]
    const b = k.box
    const out: Actor[] = []
    if (b) {
      for (const a of actorsIn({ x: k.x + b.x, y: k.y + b.y, width: b.width, height: b.height }, Type as never)) if (a !== this) out.push(a)
      return out as T[]
    }
    // Its feet: the boxes around them, and the actors standing on the very same point.
    for (const o of grid.near(k.x, k.y, k.x, k.y)) {
      if (o === k || (Type && !(o.actor instanceof Type))) continue
      const ob = o.box
      const inside = ob ? k.x >= o.x + ob.x && k.x < o.x + ob.x + ob.width && k.y >= o.y + ob.y && k.y < o.y + ob.y + ob.height : o.x === k.x && o.y === k.y
      if (inside) out.push(o.actor)
    }
    if (out.length > 1) out.sort((p, q) => p[track].order - q[track].order)
    return out as T[]
  }
}

/** A link's property: the target, looked up on every read (null once it is removed). */
function defineLink(actor: Actor, name: string, id: string | null) {
  let target = id
  Object.defineProperty(actor, name, {
    enumerable: true,
    get: () => (target === null || currentPhase() === 'picture' ? null : (ids.get(target) ?? null)),
    set: (v: unknown) => {
      checkChange(`setting ${name}`)
      target = linkId(v, `${nameOf(actor)}.${name}`)
    },
  })
}

/** The id a link keeps for an actor given in the code: only placed actors can be linked. */
function linkId(v: unknown, where: string): string | null {
  if (v === null || v === undefined) return null
  if (!(v instanceof Actor)) throw new Error(`${where}: a link is a placed actor, or null.`)
  if (v[track].id === null) throw new Error(`${where}: ${nameOf(v)} was spawned, and links are only between placed actors. Keep it in a plain field.`)
  return v[track].id
}

/** The schema of a class of actors: what its header declares (see values.ts). */
export function schemaOf(Type: Function): Schema {
  return (Type as unknown as { [SCHEMA]?: Schema })[SCHEMA] ?? EMPTY_SCHEMA
}

/** Throws when the actor was removed: what it is asked to do would be lost. */
function checkLive(actor: Actor) {
  if (actor[track].removed) throw new Error(`${nameOf(actor)} was removed: keep its id, or check .removed.`)
}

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

/** An actor's name, for an error: `guard k3f9a2x1`, `guard (spawned)`. */
function nameOf(actor: Actor) {
  return actor[track].label()
}

/** A class's name: its file's, or its class's for one in code/. */
function typeName(Type: Function) {
  return actorName(Type) ?? Type.name
}

/** What `spawn` can set on an actor: its position, and what its header declares. */
export type SpawnValues<T extends Actor> = Partial<NonNullable<T[typeof declared]>> & { x?: number; y?: number }

/**
 * Creates an actor in the world: its declared defaults, then `values`, then its `create()`.
 * Returns it once `create()` is done (the scripts it started have run to their first `yield`).
 *
 *   spawn(Villager, { x: 40, y: 96, lines: ['Nice weather.'] })
 */
export function spawn<T extends Actor>(Type: abstract new (...a: any) => T, values?: SpawnValues<T>): T {
  checkChange('spawn()')
  const schema = schemaOf(Type)
  const all = defaultsOf(schema)
  let x = 0
  let y = 0
  for (const [name, v] of Object.entries(values ?? {})) {
    if (name === 'x' || name === 'y') {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`spawn(${Type.name}): ${name} is a number, not ${String(v)}.`)
      if (name === 'x') x = v
      else y = v
      continue
    }
    const d = schema.declarations.find((x) => x.name === name)
    if (!d) {
      const known = schema.declarations.map((x) => x.name).join(', ') || 'none'
      throw new Error(`spawn(${Type.name}): "${name}" is not declared in its header (its declarations: ${known}). Plain fields cannot be set from outside.`)
    }
    all[name] = d.kind === 'link' ? linkId(v, `spawn(${Type.name}).${name}`) : checkSpawnValue(Type, d.kind, d.options, name, v)
  }
  const actor = make(Type as unknown as typeof Actor, { x, y, id: null, values: all, picture: false })
  join(actor)
  createActor(actor)
  return actor as unknown as T
}

function checkSpawnValue(Type: Function, kind: string, options: readonly string[] | undefined, name: string, v: unknown): unknown {
  const ok =
    kind === 'number' ? typeof v === 'number' && Number.isFinite(v)
    : kind === 'text' ? typeof v === 'string'
    : kind === 'flag' ? typeof v === 'boolean'
    : kind === 'lines' ? Array.isArray(v) && v.every((s) => typeof s === 'string')
    : kind === 'place' ? v === null || isPlace(v)
    : kind === 'oneOf' ? options!.includes(v as string)
    : kind === 'sprite' ? v instanceof Sprite
    : true
  if (!ok) throw new Error(`spawn(${Type.name}): "${name}" is declared as ${kind}, not ${JSON.stringify(v) ?? String(v)}.`)
  return copyValue(v)
}

/** Every declared default, as an actor gets it: each its own copy (two actors never share a list). */
function defaultsOf(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, v] of schema.defaults) out[name] = copyValue(v)
  return out
}

/**
 * Builds an actor (steps 1 to 3 of "Construction order" in the README): the `Actor`
 * constructor sets its position and declared values, then its class's fields run, seeing them.
 * Not in the world yet.
 */
function make(Type: typeof Actor, m: Omit<Making, 'track'> & { id: string | null }): Actor {
  checkActorClass(Type)
  const k = new Track(Type)
  k.id = m.id
  k.jumpedAt = currentUpdate()
  k.ranAt = currentUpdate()
  k.running = !isAllFrozen()
  making = { ...m, track: k }
  let actor: Actor
  try {
    actor = asOwner(k, () => new (Type as unknown as new () => Actor)())
  } catch (err) {
    throw blame(err, k.label())
  } finally {
    making = null
  }
  // A plain field named like a declaration would hide the value the map or spawn set.
  for (const d of schemaOf(Type).declarations) {
    const desc = Object.getOwnPropertyDescriptor(actor, d.name)
    const hidden = d.kind === 'link' ? !desc?.get : desc?.value !== m.values[d.name]
    if (hidden) throw new Error(`${k.label()}: ${d.name} is declared in the header, and a field of the class sets it again. Change its default in the header instead.`)
  }
  return actor
}

/** Puts a built actor in the world (step 4): in the grid and in queries. */
function join(actor: Actor) {
  const k = actor[track]
  k.inWorld = true
  k.order = created++
  k.shownY = k.y
  actors.push(actor)
  const list = byClass.get(actor.constructor)
  if (list) list.push(actor)
  else {
    byClass.set(actor.constructor, [actor])
    // A class new to the world: the classes found for `find` may have one more.
    kindsOf = new Map()
  }
  if (k.id !== null) ids.set(k.id, actor)
  relist(k)
}

/** Calls an actor's `create()` (step 5), naming the actor if it throws. */
function createActor(actor: Actor) {
  const k = actor[track]
  if (!actor.create) return
  try {
    asOwner(k, () => actor.create!())
  } catch (err) {
    throw blame(err, k.label())
  }
}

// --- Actor classes ----------------------------------------------------------
//
// An actor is actors/<name>.ts, exporting its class: its header, its behavior. The name is
// the file's: maps place an actor by it, with its own values. The engine registers the
// classes once game.js is imported. Reuse goes through `extends`.

/** The classes of actors/*.ts, by name, and the other way round. */
let classes = new Map<string, typeof Actor>()
let names = new WeakMap<Function, string>()
/** Classes checked already (see `checkActorClass`). */
let checked = new WeakSet<Function>()

/** Called by `loadGame`, before the game's code runs: no class of an earlier run stays. */
export function resetActorClasses() {
  classes = new Map()
  names = new WeakMap()
  checked = new WeakSet()
}

/**
 * Registers the default export of each actors/*.ts, by file name (see engine.ts), checking
 * each: an actor class, with no update().
 */
export function registerActors(found: Record<string, unknown>) {
  for (const [name, Type] of Object.entries(found)) {
    if (typeof Type !== 'function' || !(Type.prototype instanceof Actor)) {
      throw new Error(`actors/${name}.ts must end with \`export default class … extends Actor\` (or a class extending one).`)
    }
    classes.set(name, Type as typeof Actor)
    names.set(Type, name)
    checkActorClass(Type)
  }
}

/** Throws for a class with an update(): actors run over time through scripts. */
function checkActorClass(Type: Function) {
  if (checked.has(Type)) return
  if ('update' in Type.prototype) {
    throw new Error(`${typeName(Type)}: Actors have no update(): start a script in create() (a loop with yield wait() runs every update).`)
  }
  checked.add(Type)
}

/** The classes of actors/*.ts, by name: what maps place. */
export function actorClasses(): ReadonlyMap<string, typeof Actor> {
  return classes
}

/** The name of a class's file (actors/<name>.ts), or null for a class defined in code/. */
export function actorName(Type: Function): string | null {
  return names.get(Type) ?? null
}

/**
 * Builds an actor outside the world, for the editor to draw it (steps 1 to 3, with no
 * create()): with its declared defaults, then `values` (a placed actor's, checked already).
 * Links read null. Run it in the `picture` phase.
 */
export function pictureActor(Type: typeof Actor, values: Record<string, unknown> = {}, id: string | null = null): Actor {
  return make(Type, { x: 0, y: 0, id, values: { ...defaultsOf(schemaOf(Type)), ...values }, picture: true })
}

/**
 * Creates every actor placed on the maps and puts the sprites the maps place in the world:
 * steps 6 and 7 of a game's start. Every placed actor is built and in the world first, map by
 * map (by name), in each map's order; ids and links are checked; then each one's `create()`
 * runs in the same order, so every link resolves inside `create()`. A map that sets what a
 * class does not declare, places an actor with no actors/<name>.ts or a sprite with no
 * sprites/<name>.png, or an actor without an id, is an error to fix, rather than a value or a
 * thing silently missing.
 */
export function placeActors() {
  placeSprites()
  const made: Actor[] = []
  const links: { file: string; actor: Actor; name: string; id: string; target: Function }[] = []
  const at = new Map<string, string>()
  for (const p of placements()) {
    const Type = classes.get(p.actor)
    const file = `maps/${p.map}.json`
    if (!Type) {
      const known = [...classes.keys()].join(', ') || 'none'
      throw new Error(`${file} places a ${p.actor}, but there is no actors/${p.actor}.ts (the actors: ${known}).`)
    }
    const where = `the ${p.actor} at (${p.localX}, ${p.localY})`
    if (typeof p.id !== 'string' || !p.id) throw new Error(`${file}: ${where} has no id. Open the game in the editor once.`)
    const twin = at.get(p.id)
    if (twin) throw new Error(`${twin} and ${file}: ${where} have the same id, ${p.id}. Delete one and place it again in the editor.`)
    at.set(p.id, `${file}: ${where}`)
    const schema = schemaOf(Type)
    const values = checkValues(p.values, schema, file, p.actor)
    // A place is kept from its map's top left, as placed actors are: the game has it in the world.
    for (const d of schema.declarations) {
      const v = values[d.name]
      if (d.kind === 'place' && v) {
        const to = v as Place
        const m = maybeMap(to.map)
        if (!m) throw new Error(`${file}: "${d.name}" of ${where} leads to the map "${to.map}", and there is no maps/${to.map}.json. Set it again in the editor.`)
        values[d.name] = { map: to.map, x: m.x + to.x, y: m.y + to.y }
      }
    }
    const actor = make(Type, { x: p.x, y: p.y, id: p.id, values: { ...defaultsOf(schema), ...values }, picture: false })
    join(actor)
    made.push(actor)
    for (const d of schema.declarations) if (d.kind === 'link' && values[d.name]) links.push({ file, actor, name: d.name, id: values[d.name] as string, target: d.target! })
  }
  for (const l of links) {
    const to = ids.get(l.id)
    if (!to) throw new Error(`${l.file}: the link "${l.name}" of ${nameOf(l.actor)} leads to ${l.id}, and no placed actor has that id. Pick it again in the editor.`)
    if (!(to instanceof l.target)) throw new Error(`${l.file}: the link "${l.name}" of ${nameOf(l.actor)} leads to ${nameOf(to)}, which is no ${typeName(l.target)}. Pick it again in the editor.`)
  }
  for (const a of made) if (!a[track].removed) createActor(a)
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
/** The map the camera was in at the end of the last update (see `camera.moved`). */
let lastCameraMap: string | null = null
let cameraMoved = new Signal()

/**
 * What part of the world the screen shows: (x, y) is the world position at the top left
 * of the screen. It stays at (0, 0) unless the game moves it or makes it follow an actor.
 */
export const camera = {
  x: 0,
  y: 0,
  /**
   * The name of the map the camera is in: the map of the actor it follows, so the room the
   * player is in. Null when it follows nothing, or its actor is outside every map.
   */
  get map(): string | null {
    return cameraMap
  },
  /** Emitted when `camera.map` changes (not when a game starts): the player went into another room. */
  get moved(): Signal {
    return cameraMoved
  },
  /**
   * Keeps an actor in the middle of the screen (or stops following, with null). The camera
   * moves after every actor has updated, so it always shows where the actor ended up.
   *
   * It stays inside the map the actor is in, stopping at its edges. When the actor goes
   * into another map, the camera snaps to it at once: maps are never smaller than the
   * screen, so the maps around the one shown never appear.
   */
  follow(actor: Actor | null) {
    if (actor && actor.removed) throw new Error(`camera.follow(${nameOf(actor)}): it was removed.`)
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
 * detached. Run it in the `picture` phase.
 */
export function drawActorOn(actor: Actor, canvas: HTMLCanvasElement | OffscreenCanvas, x: number, y: number) {
  attachScreen(canvas)
  beginDraw('world')
  try {
    setOrigin(x, y)
    actor.draw?.()
  } finally {
    endDraw()
    attachScreen(null)
  }
}

/** Empties the world: called by `loadGame`, before a game's code runs. */
export function resetWorld() {
  actors = []
  ids = new Map()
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
  lastCameraMap = null
  cameraMoved = new Signal()
  camera.x = 0
  camera.y = 0
  cameraJumped = true
}

/** The actors in the world, in creation order (removed ones may still be listed until the update ends). */
export function worldActors(): readonly Actor[] {
  return actors
}

/**
 * The first actor of that class in the world (of a class that extends it too), in creation
 * order, or null: to read the hero from anywhere.
 *
 *   const hero = find(Hero)
 */
export function find<T extends Actor>(Type: abstract new (...a: any) => T): T | null {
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

/**
 * The placed actor with that id, in the world, or null (removed, or no such id). With a
 * class, throws when that actor is not one: `byId(id, Chest)` is a `Chest | null`.
 */
export function byId(id: string): Actor | null
export function byId<T extends Actor>(id: string, Type: abstract new (...a: any) => T): T | null
export function byId(id: string, Type?: abstract new (...a: any) => Actor): Actor | null {
  if (currentPhase() === 'picture') return null
  const a = ids.get(id) ?? null
  if (a && Type && !(a instanceof Type)) throw new Error(`byId(${JSON.stringify(id)}, ${Type.name}): that is ${nameOf(a)}, no ${typeName(Type)}.`)
  return a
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
 * Starts an update (step 1, see engine.ts), before the scripts it wakes: what moves from here
 * on, scripts included, moves in this update.
 */
export function startUpdate() {
  beginUpdate()
  moved.length = 0
  cameraFromX = camera.x
  cameraFromY = camera.y
  cameraJumped = false
}

/**
 * Ends the update (steps 4 and 5): the camera follows its actor, and says when it went into
 * another map (`camera.moved`); then how far actors moved is noted for the frames until the
 * next update, and the removed actors leave the lists.
 */
export function endWorldUpdate() {
  const updates = currentUpdate()
  if (target && !target[track].removed) {
    if (centerOn(target) || target[track].jumpedAt === updates) cameraJumped = true
  }
  if (cameraMap !== lastCameraMap) {
    lastCameraMap = cameraMap
    cameraMoved.emit()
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
    anyRemoved = false
  }
  endUpdate()
}

/** The game has started (its first frame is next): `camera.moved` counts from here. */
export function settleCamera() {
  lastCameraMap = cameraMap
}

/**
 * Draws the world on the screen, `alpha` (0 to 1) of the way between the update before
 * and the last one: first `ground` (the game service's draw, through the camera), then the
 * maps, then the actors from the top of the world down, then the maps' tiles that go over
 * them (a door frame, see maps.ts), then `ui` (the game's UI, on the screen itself). The
 * ground and the maps under the actors are where shadows fall (see shade.ts).
 *
 * Positions are rounded to display pixels only once, relative to the camera: an actor the
 * camera follows stays perfectly still on screen while the world scrolls behind it.
 */
export function drawWorld(alpha: number, ground?: () => void, ui?: () => void) {
  const scale = screenScale()
  const camX = cameraJumped ? camera.x : lerp(cameraFromX, camera.x, alpha)
  const camY = cameraJumped ? camera.y : lerp(cameraFromY, camera.y, alpha)
  beginDraw('world')
  try {
    inPhase('draw', () => {
      beginGround()
      setOrigin(Math.round(-camX * scale), Math.round(-camY * scale))
      if (ground) blamed('service game', ground)
      drawMaps(camX, camY, screen.width, screen.height)

      beginActors()
      for (const d of toDraw(camX, camY, alpha)) {
        if ('sprite' in d) {
          setOrigin(Math.round((d.x - camX) * scale), Math.round((d.y - camY) * scale))
          setDrawClock(null)
          drawPlacedSprite(d.sprite, 0, 0, d.turn)
          continue
        }
        const t = d.actor
        if (!t.draw) continue
        setDrawClock((d.ticks() * 1000) / TICK_RATE)
        const p = shown(t, alpha)
        setOrigin(Math.round((p.x - camX) * scale), Math.round((p.y - camY) * scale))
        const r = reachOf(() => blamed(d.label(), () => t.draw!()))
        if (r > reach) reach = r
      }
      setDrawClock(null)
      setOrigin(Math.round(-camX * scale), Math.round(-camY * scale))
      drawMaps(camX, camY, screen.width, screen.height, true)
    })

    beginDraw('ui')
    setOrigin(0, 0)
    if (ui) inPhase('ui', () => blamed('service game', ui))
  } finally {
    endDraw()
  }
}

/** Runs a piece of game code, naming `who` if it throws. */
function blamed(who: string, fn: () => void) {
  try {
    fn()
  } catch (err) {
    throw blame(err, who)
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
