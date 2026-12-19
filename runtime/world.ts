// The world: the game's actors, the camera, and the order in which they are drawn.
//
//   export default class Hero extends Actor.with({ box: sprite('hero').box('solid'), speed: number(1.25) }) {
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
//     draw() { screen.sprite(sprite('hero')) }          // around itself: (0, 0) is where it is
//   }
//
// Actors are created with `spawn(Hero, { x: 100, y: 80 })`, or placed on a map. Either way
// the engine builds it with its declared values (the header's defaults, then the map's, then
// spawn's), puts it in the world, then calls `create()`. Nothing else runs on its own: there
// is no `update()`. What an actor does over time is a script it starts.
//
// Displays refresh at other rates (120 Hz, 144 Hz…), so each displayed frame shows every
// actor between where it was before its last update and where it is now: motion is smooth on
// any display, and the game's code never sees it. An actor that `place`s itself, or was just
// created, is shown where it is, with no in-between. Drawing itself is in pictures.ts.
//
// A map also places sprites, with no code (see "Placed sprites" below): drawn among the
// actors by `y`, and walls by the boxes drawn on them.

import { clearLine, collide, type Box, type Rect, type Rects } from './collision'
import { Grid, type Listed } from './grid'
import { addFromFile, dropMap, homeOf, map, mapAt, maybeMap, onFreezeMap, onRemoveMap, placedSprites, placements, placementsIn, setWorld, showCells, solidsIn, turnedAround, type Home, type MapRect, type Placement, type Turn } from './maps'
import type { Controls } from './input'
import { blame, checkChange, checkShared, checkSteer, checkWorld, currentPhase, inPhase, steeredBy } from './phase'
import type { Player } from './players'
import { screen } from './screen'
import { Signal, asOwner, engineState, isAllFrozen, setAllFrozen, startScript, stopScripts, wait, type Script, type OwnerState, type ScriptHandle, type Task } from './scripts'
import { Sprite, findSprite } from './sprites'
import { artLayer, defaultLayer, layerIndex, layerName, type Layer } from './layers'
import { bit, collidesWith, tagName, tagSlot, type Tag } from './tags'
import { beginUpdate, currentUpdate, endUpdate, isUpdating } from './time'
import { EMPTY_SCHEMA, checkBox, checkValues, copyValue, extendSchema, isFileValue, type BoxInit, type Declaration, type Decl, type Place, type Schema } from './values'

/** Where the engine keeps its own state on each actor (a symbol: games never see it). */
const track: typeof engineState = engineState

/** @internal The engine's state of an actor. */
export class Track implements Listed, OwnerState {
  readonly kind = 'actor'
  tasks: Task[] | null = null
  /** The actor this is the state of (the grid lists tracks). */
  actor!: Actor
  /** Creation order: it breaks ties in the depth order, and queries keep it. */
  order = 0
  /** Its position and box, behind `x`, `y` and `box`: setting one keeps the grid up to date. */
  x = 0
  y = 0
  box: Box | null = null
  /** Its layer, by its place from the bottom (see layers.ts). */
  layer = 0
  /** The areas it occupied in the update before (see "Areas"), when `heldAt` is the snapshot's. */
  held: Occupied[] = []
  heldAt = -1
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
  /** The last picture it was drawn in (see pictures.ts). */
  drawnAt = 0
  /** Its own freeze (`actor.frozen`). */
  self = false
  /** The freeze of the map that placed it (`MapRect.frozen`), shared with that map's other actors; null when spawned. */
  home: Home | null = null
  /** The updates it ran until update `ranAt`, and whether it has run since (see "Freezing"). */
  ran = 0
  ranAt = 0
  running = true
  /** The update under way was counted in `ran` before it was frozen, during it. */
  countedAt = -1

  constructor(readonly type: Function) {}

  /** Frozen by its own freeze or its map's (`game.frozen` is the scheduler's). */
  get frozen(): boolean {
    return this.self || (this.home?.frozen ?? false)
  }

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

  /** Its clock goes on from now with the freeze as it is now (its own, its map's or `game.frozen` changed). */
  settle() {
    if (this.running && this.ranAt < currentUpdate() && isUpdating()) this.countedAt = currentUpdate()
    this.ran = this.clock()
    this.ranAt = currentUpdate()
    this.running = !this.frozen && !isAllFrozen()
  }
}

// --- Freezing ----------------------------------------------------------------
//
// A frozen actor (`actor.frozen`, the actors a map placed with `map.frozen`, or every actor
// with `game.frozen`) stands still in time: its scripts are skipped, keeping their place, its
// waits do not count the updates it spends frozen, and its animations hold their frame. It is still in the world: drawn, solid, found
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
  setAllFrozen(on)
  for (const a of actors) a[track].settle()
}

/** Freezes the actors a map placed, or lets them run again (`MapRect.frozen`). */
function freezeMap(r: MapRect, on: boolean) {
  checkChange('setting frozen')
  if (typeof on !== 'boolean') throw new Error(`map("${r.name}").frozen = ${String(on)}: it is true or false.`)
  if (r.removed) throw new Error(`map("${r.name}").frozen: the map was removed.`)
  const home = homeOf(r.name)
  if (home.frozen === on) return
  home.frozen = on
  // Not every update: only when a map's freeze changes, as game.frozen does.
  for (const a of actors) if (a[track].home === home) a[track].settle()
}
onFreezeMap(freezeMap)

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
// boxes, drawn on the sprite's first frame. Like a tile, the map may turn it (mirrored, quarter
// turns), around its origin: its boxes turn with it. It is drawn among the actors, by `y` (the
// hero walks behind the bookshelf and in front of it), and its boxes are walls, like a tile's:
// the actors whose tag collides with theirs stop against them (a pond's "water" box stops
// walkers, not flyers). It is not an actor: it has no `update`, no values, and `find`, `actorsIn` and
// `lucarne.actors()` never see it. Something the game reads or changes (a chest that opens)
// is an actor, with its code.
//
// Placed sprites never move: each is listed once on its own grid, over its frame (which
// holds its boxes), and found there to draw and to stop moves.

/** @internal A sprite placed on a map, in the world. */
export interface Scenery extends Listed {
  readonly sprite: Sprite
  /** Where its origin is, in game pixels. */
  readonly x: number
  readonly y: number
  /** How it is turned around its origin. */
  readonly turn: Turn
  /** Its layer, by its place from the bottom: its art's (see layers.ts). */
  readonly layer: number
  /** Its boxes in the world, with their tag's slot: none when none is drawn on the sprite. */
  readonly walls: readonly { x: number; y: number; width: number; height: number; slot: number }[]
  /** Its place in depth: placed sprites go behind the actors at the same `y`. */
  readonly order: number
}

let scenery: Scenery[] = []
const sceneryGrid = new Grid<Scenery>()
/** The actors of each class (of that class itself, not of the ones extending it), in creation
 * order: `find` looks in these, not through every actor. */
let byClass = new Map<Function, Actor[]>()
/** For each class `find` was asked for, the classes in the world that are it or extend it. */
let kindsOf = new Map<Function, Function[]>()

// --- What is drawn (see pictures.ts) ---------------------------------------------

/** How far from its feet any actor has drawn, or has its box, in game pixels. */
let reach = 0
/** How far an actor moved in the last update, at most, in game pixels. */
let lastStep = 0
/** Where every actor of the world is: what moves and `actorsIn` look in. */
const grid = new Grid<Track>()

/** @internal How far from its feet any actor has drawn, plus how far one moved in the last update. */
export function drawMargin() {
  return reach + lastStep
}

/** @internal An actor drew this far from its feet. */
export function noteReach(r: number) {
  if (r > reach) reach = r
}

/** @internal The actors listed near a rectangle of the world (give or take a cell). */
export function tracksNear(left: number, top: number, right: number, bottom: number, out: Track[]) {
  return grid.near(left, top, right, bottom, out)
}

/** @internal The sprites placed on the maps near a rectangle of the world. */
export function sceneryNear(left: number, top: number, right: number, bottom: number, out: Scenery[]) {
  return scenery.length ? sceneryGrid.near(left, top, right, bottom, out) : out
}

/** @internal The engine's state of an actor. */
export function trackOf(actor: Actor): Track {
  return actor[track]
}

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
// exactly as when the actor's own script does it.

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
  -readonly [K in keyof S as K extends 'box' | 'layer' ? never : K]: S[K] extends Decl<infer T> ? T : S[K] extends Sprite ? Sprite : never
}

/** A class of actors, for queries: `find(Hero)`, `this.touching(Slime)`. */
type ActorClass<T extends Actor> = abstract new (...a: any) => T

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
   * `box` is the engine's box (not editable): `box: sprite('hero').box('solid')`, and `layer`
   * the layer it is drawn on (`layer: 'sky'`, see `layer`). Every other key is a declaration
   * made with `number()`, `text()`, `flag()`, `lines()`, `place()`, `oneOf()`, `link()`, or a
   * sprite.
   */
  static with<C extends abstract new (...a: any) => Actor, const S extends Record<string, Decl<unknown> | Sprite | Box | BoxInit | Layer | null>>(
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
    const schema = schemaOf(new.target)
    k.box = boxReach(schema.box)
    k.layer = schema.layer === null ? defaultLayer() : layerIndex(schema.layer, `layer of ${new.target.name}`)
    for (const d of schema.declarations) {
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
    checkSteer('setting x')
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
    checkSteer('setting y')
    checkPosition(this, 'y', v)
    const k = this[track]
    moving(k)
    k.y = v
    relist(k)
  }

  /**
   * Its physics box: `{ x, y, width, height, tag }` in game pixels, (x, y) its top left
   * relative to the actor's position, never mirrored. Walls stop it, and the boxes of other
   * actors, those whose tag collides with its own (the collision matrix, on the Settings page).
   * Null: it goes through everything, and nothing bumps into it. Its header gives it one,
   * usually a sprite's: `Actor.with({ box: sprite('hero').box('solid') })`. It may change as
   * the game runs, for this actor alone, by setting a new one: a hero crouching, or flying,
   * the same rectangle with another tag (`this.box = this.box!.as('flying')`). A box written
   * by hand has the first tag unless it names one.
   */
  get box(): Box | null {
    return this[track].box
  }
  set box(v: Box | BoxInit | null) {
    checkSteer('setting box')
    const k = this[track]
    k.box = boxReach(checkBox(v, `${nameOf(this)}.box = ${JSON.stringify(v)}`))
    relist(k)
  }

  /**
   * The layer it is drawn on (see "Layers"): among the actors and placed sprites of that layer,
   * by `y`, over the layer's tiles and under the layers above. Its header gives it
   * (`Actor.with({ layer: 'sky' })`), else it is on the game's default layer; its scripts may
   * change it (a bird taking off, a hero climbing onto a bridge). Only drawing: what stops it
   * is its box's tag.
   */
  get layer(): Layer {
    return layerName(this[track].layer)
  }
  set layer(v: Layer) {
    checkChange('setting layer')
    this[track].layer = layerIndex(v, `${nameOf(this)}.layer = ${JSON.stringify(v)}`)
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
   * can still move it. `game.frozen` freezes every actor at once, `map.frozen` the actors a map
   * placed; this one stays frozen while its own is set, whatever the others do. Reads its own.
   */
  get frozen(): boolean {
    return this[track].self
  }
  set frozen(v: boolean) {
    checkChange('setting frozen')
    if (typeof v !== 'boolean') throw new Error(`${nameOf(this)}.frozen = ${String(v)}: it is true or false.`)
    const k = this[track]
    if (k.self === v) return
    k.self = v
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
   * A player steers this actor: `step`, one of its methods, is called at every update from the
   * next one with their buttons. Online, the machine of a guest who steers also runs it ahead,
   * at once, so that their own actor answers without waiting for the host, whose game still
   * decides: what it finds otherwise is put right on their screen.
   *
   *   create() { this.steer(this.player, this.walk) }
   *   walk(controls: Controls) { this.move(controls.x * this.speed, controls.y * this.speed) }
   *
   * So `step` is only what the actor does by itself: it reads the buttons and the actor's own
   * fields, moves the actor, sets those fields (a sword swinging for 12 updates), plays its
   * animation and sounds. Their machine draws the actor too, so all of it shows at once. Hits,
   * coins and everything else are a script's. A player steers one
   * actor at a time, the last one given to them. Stops with the script it returns, and waits
   * while the actor is frozen.
   */
  steer(player: Player, step: (controls: Controls) => void): ScriptHandle {
    checkLive(this)
    checkChange('steer()')
    const name = typeof step === 'function' ? step.name : ''
    if (!name || (this as unknown as Record<string, unknown>)[name] !== step) {
      throw new Error(`${nameOf(this)}.steer(player, step): step is one of its methods, without the (): this.steer(player, this.walk).`)
    }
    if (!player?.input?.controls) throw new Error(`${nameOf(this)}.steer(player, this.${name}): the first one is a player, players[0] or the one joined() gave.`)
    return startScript(this[track], steering({ actor: this, method: name }, player, step))
  }

  /**
   * Moves by (dx, dy), drawn smoothly between its two positions. An actor with a `box`
   * slides along the walls and the other actors' boxes whose tags collide with its own, and
   * around the corners it only clips. Returns whether it went the whole way (false: something
   * stopped it, to turn around for instance).
   */
  move(dx: number, dy: number): boolean {
    checkLive(this)
    checkSteer('move()')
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
    moverMask = collidesWith(box.slot)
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
   * Could it go straight to (x, y), its box swept along the line, without a wall in the way?
   * An enemy that can't stops instead of walking into the wall. The walls are the ones that
   * never move (tiles, placed sprites, outside the maps) whose tags collide with its box's:
   * actors are not, since the one it goes to would always be in the way and the others move.
   * Without a box, its feet go, as the first tag.
   */
  canReach(x: number, y: number): boolean {
    checkLive(this)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`${nameOf(this)}.canReach(${x}, ${y}): a place is two numbers.`)
    const k = this[track]
    moverMask = collidesWith(k.box?.slot ?? 0)
    return clearLine(k.x, k.y, k.box ?? NO_BOX, x - k.x, y - k.y, fixedWalls)
  }

  /**
   * Occupies an area for this update: `area` (`{ x, y, width, height }`, relative to the
   * actor where it is now, as a box is) is a `tag` for queries, a blade, a spot where it can be
   * hurt. It lives this update only: an actor occupies what it occupies every update, from a
   * script (`for (;;) { this.occupy('hurt', this.body.sprite.box('hurt')); yield wait() }`).
   * Null occupies nothing (a frame without that box). Queries see the areas of the update
   * before, once every actor occupied its own (see `touching`): who occupied first never
   * matters. Areas never block anything: physics is `box`'s.
   */
  occupy(tag: Tag, area: Rect | null): void {
    checkLive(this)
    checkChange('occupy()')
    const slot = tagSlot(tag, `${nameOf(this)}.occupy(${JSON.stringify(tag)}, …)`)
    if (area === null || area === undefined) return
    const ok = typeof area === 'object' && [area.x, area.y, area.width, area.height].every((n) => typeof n === 'number' && Number.isFinite(n)) && area.width >= 0 && area.height >= 0
    if (!ok) throw new Error(`${nameOf(this)}.occupy(${JSON.stringify(tag)}, ${JSON.stringify(area)}): an area is { x, y, width, height }, numbers, its size not below 0 (or null).`)
    const k = this[track]
    const e = (filling[filled] ??= { k, slot, l: 0, t: 0, r: 0, b: 0, cells: null, seen: 0 })
    e.k = k
    e.slot = slot
    e.l = k.x + area.x
    e.t = k.y + area.y
    e.r = e.l + area.width
    e.b = e.t + area.height
    filled++
  }

  /**
   * Moves straight to (x, y), with no in-between: a teleport, a door to another room.
   * Walls do not stop it (and an actor placed inside a wall can walk out of it).
   */
  place(x: number, y: number) {
    checkLive(this)
    checkSteer('place()')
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
    for (const c of cameras) if (c.target === this) c.target = null
    stopScripts(k)
  }

  /**
   * The actors whose box overlaps this one's (its feet when it has none), in creation order,
   * itself left out, whatever their tags: the collision matrix only says what blocks. With a
   * class, only those of that class (or extending it). Whoever moves does the checking:
   * `for (const coin of this.touching(Coin)) coin.collect()`.
   *
   * With two tags, the areas occupied in the update before (see `occupy`) instead: the actors
   * of that class whose area tagged `theirs` overlaps one of this actor's tagged `mine`.
   *
   *   for (const s of this.touching(Slime, 'blade', 'hurt')) s.hurtBy(this)
   */
  touching<T extends Actor = Actor>(Type?: ActorClass<T>): T[]
  touching<T extends Actor>(Type: ActorClass<T>, mine: Tag, theirs: Tag): T[]
  touching<T extends Actor = Actor>(Type?: ActorClass<T>, mine?: Tag, theirs?: Tag): T[] {
    checkLive(this)
    checkShared('touching()')
    const k = this[track]
    if (mine !== undefined || theirs !== undefined) return areasTouching(this, Type, mine, theirs) as T[]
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
    return inOrder(out) as T[]
  }
}

/** @internal Who a player steers, and with which of its methods. */
export interface Steering {
  readonly actor: Actor
  readonly method: string
}

function* steering(s: Steering, player: Player, step: (controls: Controls) => void): Script {
  player.steers = s
  try {
    for (;;) {
      yield wait()
      if (player.steers !== s) return
      steeredBy(player, () => step.call(s.actor, player.input.controls))
    }
  } finally {
    if (player.steers === s) player.steers = null
  }
}

/** A link's property: the target, looked up on every read (null once it is removed). */
function defineLink(actor: Actor, name: string, id: string | null) {
  let target = id
  Object.defineProperty(actor, name, {
    enumerable: true,
    configurable: true,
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

/**
 * The grid lists an actor by its box (see `relist`): an actor whose box is far from its feet
 * is found to be drawn only if the pictures look that far around the screen.
 */
function boxReach(b: Box | null): Box | null {
  if (b) noteReach(Math.max(Math.abs(b.x), Math.abs(b.y), Math.abs(b.x + b.width), Math.abs(b.y + b.height)))
  return b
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
    all[name] = d.kind === 'link' ? linkId(v, `spawn(${Type.name}).${name}`) : checkSpawnValue(Type, d, v)
  }
  const actor = make(Type as unknown as typeof Actor, { x, y, id: null, values: all, picture: false })
  join(actor)
  createActor(actor)
  return actor as unknown as T
}

function checkSpawnValue(Type: Function, d: Declaration, v: unknown): unknown {
  // As a map file holds it, but a sprite itself rather than its name.
  if (d.kind === 'sprite' ? !(v instanceof Sprite) : !isFileValue(d, v)) throw new Error(`spawn(${Type.name}): "${d.name}" is declared as ${d.kind}, not ${JSON.stringify(v) ?? String(v)}.`)
  return copyValue(v)
}

/** Every declared default, as an actor gets it: each its own copy (two actors never share a list). */
function defaultsOf(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, v] of schema.defaults) out[name] = copyValue(v)
  return out
}

/**
 * Builds an actor (steps 1 to 3 of "Construction order", docs/actors.md): the `Actor`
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
  placeAll(placements().map((p) => ({ ...p, file: `maps/${p.map}.json`, home: homeOf(p.map) })), null)
}

/** An actor placed on a map, in the world, the file that places it (for errors) and its map's freeze. */
type Placing = Placement & { localX: number; localY: number; file: string; home: Home }

/** A map added while the game plays whose actors are being placed (see `addMap`). */
interface Copying {
  /** Its name (`dungeon#2`), and its file's (`dungeon`). */
  name: string
  source: string
  /** What the ids of its file's actors take after them in it: `#2`. */
  suffix: string
  /** The ids of its file's actors: a link to one of them leads to its twin in this map. */
  ids: Set<string>
}

/**
 * Builds placed actors, puts them in the world, then runs each one's `create()`, in order
 * (see `placeActors`). For a map added, each actor's id, its links to the actors of its file
 * and its places into that file's map are its own: what was checked when the game started holds.
 */
function placeAll(list: Placing[], copy: Copying | null) {
  const made: Actor[] = []
  const links: { file: string; actor: Actor; name: string; id: string; target: Function }[] = []
  const at = new Map<string, string>()
  for (const p of list) {
    const Type = classes.get(p.actor)
    const file = p.file
    if (!Type) {
      const known = [...classes.keys()].join(', ') || 'none'
      throw new Error(`${file} places a ${p.actor}, but there is no actors/${p.actor}.ts (the actors: ${known}).`)
    }
    const where = `the ${p.actor} at (${p.localX}, ${p.localY})`
    if (typeof p.id !== 'string' || !p.id) throw new Error(`${file}: ${where} has no id. Open the game in the editor once.`)
    const id = copy ? p.id + copy.suffix : p.id
    const twin = at.get(id)
    if (twin) throw new Error(`${twin} and ${file}: ${where} have the same id, ${p.id}. Delete one and place it again in the editor.`)
    at.set(id, `${file}: ${where}`)
    const schema = schemaOf(Type)
    const values = checkValues(p.values, schema, file, p.actor)
    // A place is kept from its map's top left, as placed actors are: the game has it in the world.
    for (const d of schema.declarations) {
      const v = values[d.name]
      if (d.kind === 'place' && v) {
        const to = v as Place
        const into = copy && to.map === copy.source ? copy.name : to.map
        const m = maybeMap(into)
        if (!m) throw new Error(`${file}: "${d.name}" of ${where} leads to the map "${to.map}", and there is no maps/${to.map}.json. Set it again in the editor.`)
        values[d.name] = { map: into, x: m.x + to.x, y: m.y + to.y }
      }
      if (d.kind === 'link' && copy && typeof v === 'string' && copy.ids.has(v)) values[d.name] = v + copy.suffix
    }
    const actor = make(Type, { x: p.x, y: p.y, id, values: { ...defaultsOf(schema), ...values }, picture: false })
    // Frozen with its map from the start: its create() runs, its scripts wait for the map to wake.
    const k = actor[track]
    k.home = p.home
    k.running = !k.frozen && !isAllFrozen()
    join(actor)
    made.push(actor)
    // A map added has its links checked with its file's, when the game started: one that leads
    // out of it reads null once its actor is removed, as any link does.
    if (!copy) for (const d of schema.declarations) if (d.kind === 'link' && values[d.name]) links.push({ file, actor, name: d.name, id: values[d.name] as string, target: d.target! })
  }
  for (const l of links) {
    const to = ids.get(l.id)
    if (!to) throw new Error(`${l.file}: the link "${l.name}" of ${nameOf(l.actor)} leads to ${l.id}, and no placed actor has that id. Pick it again in the editor.`)
    if (!(to instanceof l.target)) throw new Error(`${l.file}: the link "${l.name}" of ${nameOf(l.actor)} leads to ${nameOf(to)}, which is no ${typeName(l.target)}. Pick it again in the editor.`)
  }
  for (const a of made) if (!a[track].removed) createActor(a)
}

// --- Maps added, and maps removed -----------------------------------------------
//
// A game may add a map of the files to the world again while it plays: a dungeon's floors, a
// house for each player. It is the map as drawn, in another place (see maps.ts for where), with
// its own name (`dungeon#2`), its sprites, and its actors as the map places them, each with its
// own id (`k3f9a2x1#2`). It is drawn, never copied from the world: a running actor cannot be
// copied, so neither is a map. Maps are added in the same order on every play of the same
// game, so those names and ids are the same every time: a save may name them. Any map may be
// removed, one added or one of the files. Both live in the running game only: a restart has
// every map of the files, and none added.

/**
 * Adds a map of the files to the world again, while the game plays, as it is drawn: its
 * tiles, its sprites, and its actors as it places them, in a free place of its own, away from
 * every other map. What the game changed in the maps of that file is not in it, and its actors
 * run even if the map is Frozen in the editor: a map that is only a pattern stays frozen, and
 * each map added from it plays. Each of its actors is built and put in the world, then their
 * `create()` runs, as when the game starts: a link to an actor of the map leads to its twin in
 * this one, a place into the map leads into this one. Returns where it is, once every
 * `create()` is done.
 *
 *   const floor = addMap('dungeon')                // dungeon#1, then dungeon#2…
 *   hero.place(floor.x + 40, floor.y + 96)
 *   …
 *   floor.remove()                                 // and every actor still in it
 *
 * It is named after its file and its number, counting every map added from that file since
 * the game started, and its actors' ids are their file's followed by the same `#<number>`. A
 * restart has none.
 */
export function addMap(name: string): MapRect {
  checkChange('addMap()')
  if (typeof name !== 'string') throw new Error(`addMap(${String(name)}): a map's name, as in maps/ ("dungeon").`)
  const d = addFromFile(name)
  placeSprites()
  const suffix = d.name.slice(d.name.indexOf('#'))
  const home = homeOf(d.name)
  // Its actors are those of its file, by their ids there: its links and places lead into it.
  const ids = new Set(placementsIn(d.name).map((p) => p.id ?? ''))
  placeAll(placementsIn(d.name).map((p) => ({ ...p, file: `maps/${name}.json`, home })), { name: d.name, source: name, suffix, ids })
  return map(d.name)
}

/** Takes a map out of the world (`MapRect.remove`), with every actor standing in it. */
function removeMap(r: MapRect) {
  checkChange('remove()')
  const inside: Track[] = []
  for (const k of grid.near(r.x, r.y, r.x + r.width, r.y + r.height)) {
    if (k.x >= r.x && k.x < r.x + r.width && k.y >= r.y && k.y < r.y + r.height) inside.push(k)
  }
  for (const k of inside.sort((a, b) => a.order - b.order)) k.actor.remove()
  dropMap(r.name)
  placeSprites()
}
onRemoveMap(removeMap)

/**
 * A guest online shows the host's maps (`worldText`) and the changed cells it sees, before
 * painting a picture.
 */
export function showWorld(world: string, cells: ReadonlyMap<string, string>) {
  if (setWorld(world)) placeSprites()
  showCells(cells)
}

/** Puts the sprites the maps place in the world: before the actors, so that their walls
 * are there from the first `create()`. A guest online places them alone, to paint them. */
export function placeSprites() {
  scenery = []
  sceneryGrid.clear()
  const list = placedSprites()
  list.forEach((p, i) => {
    const s = findSprite(p.sprite)
    if (!s) throw new Error(`maps/${p.map}.json places the sprite "${p.sprite}", but there is no sprites/${p.sprite}.png.`)
    const walls: Scenery['walls'][number][] = []
    for (const box of s.art.boxes[0]) {
      if (!box || box.width <= 0 || box.height <= 0) continue
      const b = turnedAround({ x: box.x, y: box.y, width: box.width, height: box.height }, p.turn)
      walls.push({ x: p.x + b.x, y: p.y + b.y, width: b.width, height: b.height, slot: box.slot })
    }
    const item: Scenery = {
      sprite: s,
      x: p.x,
      y: p.y,
      turn: p.turn,
      layer: artLayer(s.art.layer),
      walls,
      // Negative, in the maps' order: behind every actor at the same y, and among themselves
      // in the same order on every display.
      order: i - list.length,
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

/** An actor's box in the world: its left, top, width, height, and its tag's slot. */
export type WallBox = readonly [number, number, number, number, number]

/** The other actors' boxes around the one a guest steers, as the host sent them: there are no actors on its machine. */
let hostWalls: readonly WallBox[] | null = null

/** @internal Runs `fn` with the host's actors as walls, instead of this machine's (see net/predict.ts). */
export function amongWalls(list: readonly WallBox[], fn: () => void) {
  hostWalls = list
  try {
    fn()
  } finally {
    hostWalls = null
  }
}

/** @internal The boxes of the other actors that stop this one, at most `reach` pixels from its own. */
export function wallsAround(actor: Actor, reach: number): WallBox[] {
  const me = actor[track]
  const b = me.box
  if (!b) return []
  const mask = collidesWith(b.slot)
  const left = me.x + b.x - reach
  const top = me.y + b.y - reach
  const right = me.x + b.x + b.width + reach
  const bottom = me.y + b.y + b.height + reach
  const out: WallBox[] = []
  for (const k of grid.near(left, top, right, bottom)) {
    const o = k.box
    if (!o || k === me || !(mask & bit(o.slot))) continue
    const x = k.x + o.x
    const y = k.y + o.y
    if (x <= right && x + o.width >= left && y <= bottom && y + o.height >= top) out.push([x, y, o.width, o.height, o.slot])
  }
  return out
}

/** The actor moving (its own box is not a wall to it). */
let mover: Actor | null = null
/** The tags the box moving (or asking `canReach`) collides with, as a mask (see tags.ts). */
let moverMask = 0

/**
 * The walls of a move, those whose tags collide with the mover's (`moverMask`): the boxes of
 * tiles, everything outside the maps, the boxes of the sprites placed on the maps, and the
 * other actors' boxes. An actor that should be walked through (a coin, a trigger) has a box
 * whose tag collides with nothing, or none. Only the actors near the move are looked at (see
 * grid.ts).
 */
function walls(left: number, top: number, right: number, bottom: number, out: Rects) {
  fixedWalls(left, top, right, bottom, out)
  nearMove.length = 0
  if (hostWalls) {
    for (const [x, y, width, height, slot] of hostWalls) {
      if (!(moverMask & bit(slot)) || x > right || x + width < left || y > bottom || y + height < top) continue
      out.add(x, y, width, height)
    }
    return
  }
  for (const k of grid.near(left, top, right, bottom, nearMove)) {
    const b = k.box
    if (!b || k.actor === mover || !(moverMask & bit(b.slot))) continue
    const x = k.x + b.x
    const y = k.y + b.y
    if (x > right || x + b.width < left || y > bottom || y + b.height < top) continue
    out.add(x, y, b.width, b.height)
  }
}

/**
 * The walls that never move, those whose tags collide with `moverMask`: the boxes of tiles,
 * everything outside the maps, the boxes of the sprites placed on the maps. What `canReach`
 * looks at.
 */
function fixedWalls(left: number, top: number, right: number, bottom: number, out: Rects) {
  solidsIn(left, top, right, bottom, out, moverMask)
  if (scenery.length) {
    sceneryNearMove.length = 0
    for (const s of sceneryGrid.near(left, top, right, bottom, sceneryNearMove)) {
      for (const w of s.walls) {
        if (!(moverMask & bit(w.slot)) || w.x > right || w.x + w.width < left || w.y > bottom || w.y + w.height < top) continue
        out.add(w.x, w.y, w.width, w.height)
      }
    }
  }
}

/** A box of no size: an actor without one asks whether its feet could go there. */
const NO_BOX: Rect = Object.freeze({ x: 0, y: 0, width: 0, height: 0 })

/** The actors the grid found near a move (kept, not to allocate). */
const nearMove: Track[] = []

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
  readonly movedSignal = new Signal()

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

  /** @internal Back to (0, 0), following nothing. */
  reset() {
    this.x = this.y = this.fromX = this.fromY = 0
    this.offset = { x: 0, y: 0 }
    this.target = null
    this.aim = null
    this.jumped = true
    this.inMap = this.lastMap = null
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

/** @internal The top left of a screen with `at` in the middle, kept inside a map. */
export function cornerOf(at: Point, m: MapRect | null): Point {
  const x = at.x - screen.width / 2
  const y = at.y - screen.height / 2
  return m ? { x: within(x, m.x, m.x + m.width - screen.width), y: within(y, m.y, m.y + m.height - screen.height) } : { x, y }
}

/**
 * Centers a camera on its actor, or where its `look` says, inside the actor's map. Returns
 * whether it changed map.
 */
function centerOn(c: Camera, actor: Actor | null) {
  if (!actor) return false
  const at = c.aim ? aimOf(c.aim) : actor
  const m = mapAt(actor.x, actor.y)
  const to = cornerOf(at, m)
  c.x = to.x
  c.y = to.y
  const changed = (m?.name ?? null) !== c.inMap
  c.inMap = m?.name ?? null
  return changed
}

/** Between lo and hi; lo when the map is smaller than the screen (a hand-edited file). */
function within(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(v, Math.max(lo, hi)))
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
  filled = 0
  readableCount = 0
  areaGrid.clear()
  reach = 0
  lastStep = 0
  moved.length = 0
  created = 0
  anyRemoved = false
  removedClasses.clear()
  camera.reset()
  ;(camera as { movedSignal: Signal }).movedSignal = new Signal()
  cameras = [camera]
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
  checkWorld('find()')
  checkShared('find()')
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
  checkWorld('byId()')
  checkShared('byId()')
  if (currentPhase() === 'picture') return null
  const a = ids.get(id) ?? null
  if (a && Type && !(a instanceof Type)) throw new Error(`byId(${JSON.stringify(id)}, ${Type.name}): that is ${nameOf(a)}, no ${typeName(Type)}.`)
  return a
}

/** Sorts actors found by a query in creation order, whatever the grid's: the same answer on every display. */
function inOrder<T extends Actor>(out: T[]): T[] {
  if (out.length > 1) out.sort((p, q) => p[track].order - q[track].order)
  return out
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
 * and the ones without a box whose feet are in it, whatever their tags. With a class, only
 * actors of that class (or of a class that extends it). Edges that only touch do not count.
 *
 *   // what stands just in front of the hero, facing east
 *   const ahead = actorsIn({ x: this.x + 6, y: this.y - 4, width: 8, height: 8 })
 *
 * With a tag, the actors of that class whose area tagged so, occupied in the update before
 * (see `occupy`), overlaps it: `actorsIn(blast, Slime, 'hurt')`.
 *
 * The engine looks only near the area, however many actors the world holds.
 */
export function actorsIn(area: Area): Actor[]
export function actorsIn<T extends Actor>(area: Area, Type: ActorClass<T>): T[]
export function actorsIn<T extends Actor>(area: Area, Type: ActorClass<T>, tag: Tag): T[]
export function actorsIn(area: Area, Type?: ActorClass<Actor>, tag?: Tag): Actor[] {
  checkWorld('actorsIn()')
  checkShared('actorsIn()')
  if (tag !== undefined) {
    const slot = tagSlot(tag, `actorsIn(area, ${Type?.name ?? 'Actor'}, ${JSON.stringify(tag)})`)
    return inOrder(areasIn(area.x, area.y, area.x + area.width, area.y + area.height, slot, Type ?? null, null, [], new Set()))
  }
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
  return inOrder(out)
}

/**
 * Starts an update (step 1, see engine.ts), before the scripts it wakes: what moves from here
 * on, scripts included, moves in this update.
 */
export function startUpdate() {
  beginUpdate()
  snapshotAreas()
  moved.length = 0
  for (const c of cameras) {
    c.fromX = c.x
    c.fromY = c.y
    c.jumped = false
  }
}

/**
 * Ends the update (steps 4 and 5): the camera follows its actor, and says when it went into
 * another map (`camera.moved`); then how far actors moved is noted for the frames until the
 * next update, and the removed actors leave the lists.
 */
export function endWorldUpdate() {
  const updates = currentUpdate()
  for (const c of cameras) {
    const t = c.target
    if (t && !t[track].removed) {
      if (centerOn(c, t) || t[track].jumpedAt === updates) c.jumped = true
    }
    if (c.inMap !== c.lastMap) {
      c.lastMap = c.inMap
      c.movedSignal.emit()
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
    anyRemoved = false
  }
  endUpdate()
}

/** The game has started (its first frame is next): `camera.moved` counts from here. */
export function settleCamera() {
  for (const c of cameras) c.lastMap = c.inMap
}

// --- Areas ------------------------------------------------------------------
//
// What an actor occupies, for queries: a blade, the spot where it can be hurt, a smell. Like
// drawing, it is immediate: an area lives the update it is occupied in, and an actor occupies
// what it occupies every update, from a script. Nothing is kept, so nothing is forgotten: an
// area no script occupies anymore is gone.
//
// Queries read the areas of the update before, frozen once every script has run
// (`snapshotAreas`, as the next update starts): every actor sees every area, whoever occupied
// first, and an area occupied for a single update is seen by all, once. Areas made in the
// start sequence (create()) are seen in the first update.

/** @internal An area occupied in an update: whose, its tag's slot, where in the world. */
export interface Occupied extends Listed {
  k: Track
  slot: number
  l: number
  t: number
  r: number
  b: number
}

/** The areas occupied in the update under way: the first `filled` (kept from update to update, not to allocate). */
let filling: Occupied[] = []
let filled = 0
/** The areas of the update before: the first `readableCount`, what queries read. */
let readable: Occupied[] = []
let readableCount = 0
/** Counts the snapshots: a track's `held` is this one's when its `heldAt` says so. */
let snapshots = 0
const areaGrid = new Grid<Occupied>()
const areasFound: Occupied[] = []

/** Freezes the areas occupied since the last snapshot: from now on, what queries read. */
function snapshotAreas() {
  const was = readable
  readable = filling
  readableCount = filled
  filling = was
  filled = 0
  snapshots++
  areaGrid.clear()
  for (let i = 0; i < readableCount; i++) {
    const e = readable[i]
    e.cells = null
    areaGrid.set(e, e.l, e.t, e.r, e.b)
    const k = e.k
    if (k.heldAt !== snapshots) {
      k.heldAt = snapshots
      k.held.length = 0
    }
    k.held.push(e)
  }
}

/**
 * Pushes into `out` the actors of `Type` (any, with null) with an area tagged `slot`
 * overlapping the rectangle, `except` left out, each once (`seen`: the ones found already).
 */
function areasIn(l: number, t: number, r: number, b: number, slot: number, Type: ActorClass<Actor> | null, except: Track | null, out: Actor[], seen: Set<Track>): Actor[] {
  areasFound.length = 0
  for (const e of areaGrid.near(l, t, r, b, areasFound)) {
    const k = e.k
    if (e.slot !== slot || k === except || k.removed || seen.has(k)) continue
    if (Type && !(k.actor instanceof Type)) continue
    if (!(e.l < r && e.r > l && e.t < b && e.b > t)) continue
    seen.add(k)
    out.push(k.actor)
  }
  return out
}

/** `actor.touching(Type, mine, theirs)`: the areas of the update before. */
function areasTouching(actor: Actor, Type: ActorClass<Actor> | undefined, mine: Tag | undefined, theirs: Tag | undefined): Actor[] {
  const where = `${nameOf(actor)}.touching(${Type?.name ?? 'Actor'}, ${JSON.stringify(mine)}, ${JSON.stringify(theirs)})`
  if (mine === undefined || theirs === undefined) throw new Error(`${where}: with tags, give two, its own and theirs: this.touching(Slime, 'blade', 'hurt').`)
  const ms = tagSlot(mine, where)
  const ts = tagSlot(theirs, where)
  const k = actor[track]
  const out: Actor[] = []
  if (k.heldAt !== snapshots) return out
  const seen = new Set<Track>()
  for (const e of k.held) if (e.slot === ms) areasIn(e.l, e.t, e.r, e.b, ts, Type ?? null, k, out, seen)
  return inOrder(out)
}

/**
 * @internal The boxes of the world, for `lucarne.boxes()` and the play overlay: each actor's
 * physics box, and the areas occupied in the last update, in world pixels.
 */
export function worldBoxes(): { actor: Actor; kind: 'box' | 'area'; tag: string; slot: number; x: number; y: number; width: number; height: number }[] {
  const out: ReturnType<typeof worldBoxes> = []
  for (const a of actors) {
    const k = a[track]
    if (k.removed || !k.box) continue
    out.push({ actor: a, kind: 'box', tag: tagName(k.box.slot), slot: k.box.slot, x: k.x + k.box.x, y: k.y + k.box.y, width: k.box.width, height: k.box.height })
  }
  // Between updates, the areas the last one occupied (they become what queries read next).
  const list = isUpdating() ? readable : filling
  const count = isUpdating() ? readableCount : filled
  for (let i = 0; i < count; i++) {
    const e = list[i]
    if (e.k.removed) continue
    out.push({ actor: e.k.actor, kind: 'area', tag: tagName(e.slot), slot: e.slot, x: e.l, y: e.t, width: e.r - e.l, height: e.b - e.t })
  }
  return out
}
