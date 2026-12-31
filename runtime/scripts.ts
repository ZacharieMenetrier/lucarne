// Scripts: the only way game code runs over time. A script is a generator (`function*`) that
// an actor or a service starts, and that yields what it waits for:
//
//   *talk(): Script {
//     this.line = 'Want a sword?'
//     yield press('south')           // until the south button is pressed again
//     this.line = ''
//     yield wait(30)                 // half a second: 30 updates
//   }
//
//   create() { this.start(this.talk()) }
//
// The scheduler is synchronous: no promises, no microtasks. A started script runs at once,
// inside `start()`, until its first `yield`. Every waiting script then resumes at the start
// of an update, one at a time, in the order it started waiting, and runs until its next
// `yield`: so a script moves the same way on every display, and when an AI steps the game.
//
// A script belongs to the actor or service whose `start()` was called. Removing an actor
// stops its scripts: their `finally` blocks run before `remove()` returns. A frozen actor's
// scripts are skipped, keeping their place, and its waits do not count the updates it spends
// frozen (see `frozen` in world.ts): a service's scripts always run.

import { input, type Button, type Input, type Pointer } from './input'
import { blame, checkChange, currentPhase, inPhase } from './phase'
import { currentUpdate } from './time'

/** Declared for TypeScript only: what makes a value something a script can yield. */
declare const waitable: unique symbol

/** What a script yields: `wait()`, `press()`, `tap()`, `until()`, a signal, a script's handle, an animation's `play()` or `shows()`. */
export interface Waitable {
  readonly [waitable]: true
}

/** A script: what a `function*` started with `start()` is. `R` is what it returns to `yield*`. */
export type Script<R = void> = Generator<Waitable | Script<unknown>, R, unknown>

/** What `start()` returns: yield it to wait until that script ends. */
export interface ScriptHandle extends Waitable {
  /** It ended: returned, stopped, threw, or its owner was removed. */
  readonly done: boolean
  /** Stops it: its `finally` blocks run, now. */
  stop(): void
}

// --- Owners ---------------------------------------------------------------------

/** Where the engine keeps its own state on actors and services (a symbol: games never see it). */
export const engineState = Symbol('lucarne')

/** What the scheduler needs of an actor or a service. */
export interface OwnerState {
  readonly kind: 'actor' | 'service'
  /** Its scripts that have not ended (null: none started yet). */
  tasks: Task[] | null
  /** Its name in errors and in `lucarne.scripts()`: `guard k3f9a2x1`, `service dialogue`. */
  label(): string
  /** Its own freeze (`actor.frozen`): always false for a service. */
  readonly frozen: boolean
  /** The updates it ran, the one under way included: what its waits count. A service's is
   *  `currentUpdate()`; an actor's stops while it is frozen. */
  clock(): number
  /** The updates it finished running: what its animations play by (a service's: `time.ticks`). */
  ticks(): number
}

/**
 * The owner whose code runs now, outside scripts too: the actor being built or created, the
 * service being built or created. An animation takes its clock from it (see animation.ts).
 */
let context: OwnerState | null = null

/** Runs `fn` as `owner`'s code (its field initializers, its `create()`). */
export function asOwner<T>(owner: OwnerState, fn: () => T): T {
  const before = context
  context = owner
  try {
    return fn()
  } finally {
    context = before
  }
}

/** The owner whose code runs now, or null. */
export function ownerState(): OwnerState | null {
  return context
}

// --- Tasks ----------------------------------------------------------------------

/** Generators the engine has run: one is never started twice. */
let startedGenerators = new WeakSet<object>()

/** Thrown through a script to end it now, as `return` would (`remove()` from its own script). */
class Stopping {
  constructor(readonly task: Task) {}
}

/** Thrown through every script to end the update at once: `game.restart()`. */
const RESTART = { restart: true }

/** What a wait is, for the wake phase (see `Waiting.what`). */
const OTHER = 0
const UPDATES = 1
const PRESS = 2

/** What a script yields. Subclasses say when it is over (`ready`), checked at the start of updates. */
export abstract class Waiting implements Waitable {
  declare readonly [waitable]: true
  /** @internal The engine's own waits, told apart without `instanceof` (the wake phase runs it for every script). */
  readonly what: number = OTHER
  /** @internal It starts waiting on this (in the update it yielded). */
  begin(_t: Task): void {}
  /** @internal Is the wait over, now, at the start of an update? */
  abstract ready(t: Task): boolean
  /** @internal It stops waiting on this (woken, or stopped). */
  end(_t: Task): void {}
  /** @internal What `lucarne.scripts()` says it waits on. */
  abstract label(t: Task): string
}

/** A started script. */
export class Task extends Waiting implements ScriptHandle {
  /** Being run by the engine now (maybe inside another script's start()): it cannot be told to return. */
  active = false
  done = false
  /** The update it ended in. */
  endedAt = -1
  /** Stopped while it runs: it ends as soon as control comes back to the engine. */
  stopping = false
  /** Its generators: the script, then each `yield sub()` it is inside of. */
  readonly stack: Generator<unknown, unknown, unknown>[]
  /** What it waits for now, or null while it runs. */
  wait: Waiting | null = null
  /** When it started waiting: the order scripts wake in. */
  seq = 0
  /** A number its wait keeps (an update to reach, when a signal came). */
  n = 0
  /** The update it last went on through a `wait(0)` in, and how many times (see GO_ON_LIMIT). */
  goneOnAt = -1
  goneOn = 0

  constructor(
    readonly owner: OwnerState,
    script: Generator<unknown, unknown, unknown>,
  ) {
    super()
    this.stack = [script]
  }

  stop() {
    stopTask(this)
  }

  // A script's handle is a wait too: until that script ends (at the next update, at the soonest).
  /** @internal */
  ready() {
    return this.done && this.endedAt < currentUpdate()
  }
  /** @internal */
  label() {
    return 'script'
  }
}

/** The script the engine runs now (null: none), and the ones it runs inside of. */
let running: Task | null = null
/** Scripts waiting, in the order they started their wait. */
let waiting: Task[] = []
let seq = 0
/** Scripts waiting for a press: none, and the wake phase skips looking for them. */
let pressWaits = 0
/** `game.frozen`: every actor's scripts are skipped (set by world.ts, see `freezeGame`). */
let allFrozen = false
/** `game.restart()` was called: the update stops, and the runner starts the game again. */
let restartAsked = false

function isGenerator(v: unknown): v is Generator<unknown, unknown, unknown> {
  return typeof v === 'object' && v !== null && (v as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] === 'Generator'
}

/** What `start()` gives on a guest online: a script that never runs and never ends. */
class Never extends Waiting implements ScriptHandle {
  readonly done = false
  stop() {}
  ready() {
    return false
  }
  label() {
    return 'script'
  }
}
const NEVER = new Never()

/**
 * A guest online runs no script: the server does, and sends what they change (see
 * net/replica.ts). `start()` there starts nothing.
 */
let inert = false

/** @internal Scripts start nothing from now on (a guest online), until the scripts are forgotten. */
export function setScriptsInert(on: boolean) {
  inert = on
}

/** Starts a script owned by `owner`: it runs now until its first `yield`. See `Actor.start`. */
export function startScript(owner: OwnerState, script: unknown): ScriptHandle {
  if (inert) return NEVER
  if (typeof script === 'function') throw new Error('start() takes a running script: this.start(this.patrol()), with the ().')
  if (!isGenerator(script)) throw new Error(`start() takes a script, made by calling a function*: this.start(this.patrol()). Got ${describeValue(script)}.`)
  if (startedGenerators.has(script)) throw new Error('This script was started already: call its function* again for another one.')
  checkChange('start()')
  const t = new Task(owner, script)
  startedGenerators.add(script)
  ;(owner.tasks ??= []).push(t)
  run(t, undefined, false)
  // A script started by one that its owner's removal stopped meanwhile: that one ends now.
  if (running?.stopping) throw new Stopping(running)
  return t
}

/**
 * Runs a script until its next wait or its end: resumes its innermost generator with `value`
 * (or throws `error` into it), going in and out of `yield sub()` as it meets them.
 */
function run(t: Task, value: unknown, throwing: boolean, error?: unknown) {
  const before = running
  const beforeContext = context
  running = t
  context = t.owner
  t.active = true
  try {
    for (;;) {
      const gen = t.stack[t.stack.length - 1]
      let r: IteratorResult<unknown, unknown>
      try {
        r = throwing ? gen.throw(error) : gen.next(value)
      } catch (err) {
        if (err === RESTART) throw err
        if (err instanceof Stopping && err.task === t) {
          // The innermost generator unwound as the token passed (its finally blocks ran);
          // the others are told to return, innermost first.
          t.stack.pop()
          unwind(t)
          return
        }
        t.stack.pop()
        if (t.stack.length === 0) {
          finish(t)
          throw blame(err, t.owner.label())
        }
        // `yield sub()` is `yield* sub()`: what sub throws, the script gets where it yielded.
        throwing = true
        error = err
        continue
      }
      throwing = false
      if (t.stopping) {
        // Stopped while it ran (see `stopTask`): it ends here.
        if (!r.done) {
          finish(t)
          throw blame(new Error('A finally block cannot wait: a script that is stopped ends at once.'), t.owner.label())
        }
        t.stack.pop()
        unwind(t)
        return
      }
      if (r.done) {
        t.stack.pop()
        if (t.stack.length === 0) {
          finish(t)
          return
        }
        value = r.value
        continue
      }
      const v = r.value
      if (v === GO_ON) {
        const now = currentUpdate()
        if (t.goneOnAt !== now) {
          t.goneOnAt = now
          t.goneOn = 0
        }
        if (++t.goneOn > GO_ON_LIMIT) {
          throwing = true
          error = new Error(`wait(0) ${GO_ON_LIMIT} times in one update: a loop around wait(n) whose n stays 0 never waits, and the game would freeze. Wait 1 or more in the loop.`)
          continue
        }
        value = undefined
        continue
      }
      // The usual case first: a wait.
      if (v instanceof Waiting) {
        t.wait = v
        t.seq = ++seq
        if (v.what === UPDATES) t.n = t.owner.clock() + (v as WaitUpdates).count
        else {
          v.begin(t)
          if (v.what === PRESS) pressWaits++
        }
        waiting.push(t)
        return
      }
      if (isGenerator(v)) {
        if (startedGenerators.has(v)) {
          throwing = true
          error = new Error('This script was started already: yield a new call of its function*.')
          continue
        }
        startedGenerators.add(v)
        t.stack.push(v)
        value = undefined
        continue
      }
      throwing = true
      error = new Error(`A script yields wait(), press(), tap(), until(), a signal, a script handle, an animation's play() or shows(), or another script — got ${describeValue(v)}.`)
    }
  } finally {
    t.active = false
    running = before
    context = beforeContext
  }
}

/** Tells a script's generators to return, innermost first: their finally blocks run. */
function unwind(t: Task) {
  let failure: unknown = null
  // Its finally blocks run as the script: a `yield wait()` there is the error to report.
  const before = running
  const beforeContext = context
  running = t
  context = t.owner
  t.active = true
  try {
    failure = unwindStack(t)
  } finally {
    t.active = false
    running = before
    context = beforeContext
  }
  finish(t)
  if (failure) throw blame(failure, t.owner.label())
}

function unwindStack(t: Task): unknown {
  let failure: unknown = null
  while (t.stack.length) {
    const gen = t.stack.pop()!
    try {
      const r = gen.return(undefined)
      if (!r.done) failure ??= new Error('A finally block cannot wait: a script that is stopped ends at once.')
    } catch (err) {
      if (err === RESTART) throw err
      failure ??= err
    }
  }
  return failure
}

function finish(t: Task) {
  if (t.done) return
  t.done = true
  t.endedAt = currentUpdate()
  if (t.wait) {
    if (t.wait.what === PRESS) pressWaits--
    t.wait.end(t)
  }
  t.wait = null
  const list = t.owner.tasks
  if (list) {
    const i = list.indexOf(t)
    if (i >= 0) list.splice(i, 1)
  }
}

/** Stops a script: its `finally` blocks run now (`handle.stop()`, or its owner removed). */
function stopTask(t: Task) {
  if (t.done || t.stopping) return
  if (t.active) {
    // It is running: it cannot be told to return from inside. It ends as soon as control
    // comes back to the engine; at once when it is the one running now.
    t.stopping = true
    if (t === running) throw new Stopping(t)
    return
  }
  unwind(t)
}

/**
 * Stops every script of an owner (an actor removed). Called from one of its own scripts, the
 * script running ends too, now: nothing after `this.remove()` runs.
 */
export function stopScripts(owner: OwnerState) {
  const list = owner.tasks
  if (!list) return
  let self: Task | null = null
  for (const t of [...list]) {
    if (t.active) {
      t.stopping = true
      if (t === running) self = t
    } else unwind(t)
  }
  if (self) throw new Stopping(self)
}

// --- What a script waits for ----------------------------------------------------

class WaitUpdates extends Waiting {
  readonly what = UPDATES
  // Its `begin` is inlined in `run`: `t.n` is the clock to reach (an actor counts the updates
  // it ran, not frozen; a service, every update).
  constructor(readonly count: number) {
    super()
  }
  ready(t: Task) {
    return t.owner.clock() >= t.n
  }
  label(t: Task) {
    return `wait ${t.n - t.owner.clock()}`
  }
}

const NEXT_UPDATE = new WaitUpdates(1)

/**
 * `wait(0)`: no wait, the script goes on at once. A delay a game computes reaches 0 (a
 * cooldown spent, a random pause), and the script should then just go on. A loop around
 * `wait(n)` whose n stays 0 would never let the update end and freeze the page: a script that
 * goes on through `wait(0)` this many times in one update is stopped, at that line.
 */
const GO_ON = new WaitUpdates(0)
const GO_ON_LIMIT = 1000

/** A wait that takes what it waited for (a press, a tap): the wake phase runs these first. */
abstract class Taking extends Waiting {
  readonly what = PRESS
  /** @internal Takes it, now that it is ready: nobody else sees it this update. */
  abstract take(): void
}

class WaitPress extends Taking {
  constructor(
    readonly button: Button,
    readonly who: Input,
    private readonly name: string,
  ) {
    super()
  }
  ready() {
    return this.who.pressed(this.button)
  }
  take() {
    this.who.take(this.button)
  }
  label() {
    return `press ${this.button}${this.name}`
  }
}

/** A rectangle of the screen, in game pixels: (x, y) its top left. */
export interface ScreenArea {
  x: number
  y: number
  width: number
  height: number
}

class WaitTap extends Taking {
  /** The pointer it took, once woken. */
  pointer: Pointer | null = null
  constructor(
    readonly who: Input,
    readonly area: ScreenArea | null,
    private readonly name: string,
  ) {
    super()
  }
  /** The first pointer that started touching in the area this update, if any. */
  private found(): Pointer | null {
    const a = this.area
    for (const p of this.who.pointers) {
      if (!p.pressed) continue
      if (!a || (p.x >= a.x && p.x < a.x + a.width && p.y >= a.y && p.y < a.y + a.height)) return p
    }
    return null
  }
  ready() {
    return this.found() !== null
  }
  take() {
    this.pointer = this.found()
    this.pointer?.take()
  }
  label() {
    const a = this.area
    return `tap${a ? ` ${a.x},${a.y} ${a.width}×${a.height}` : ''}${this.name}`
  }
}

/** The script whose until condition is read now (`log()` names its owner). */
let asking: Task | null = null

/** The owner of that script, or null. */
export function askingOwner(): OwnerState | null {
  return asking?.owner ?? null
}

class WaitUntil extends Waiting {
  constructor(readonly condition: () => boolean) {
    super()
  }
  ready(t: Task) {
    // Never in the update it was yielded in, even if already true: the wake phase only looks at
    // the scripts that waited before it began (docs/scripts.md, "No same-update reactions").
    asking = t
    try {
      return inPhase('condition', this.condition) === true
    } finally {
      asking = null
    }
  }
  label() {
    return 'until'
  }
}

/** Throws unless a script is being run by the engine: `wait()` makes sense only there. */
function checkInScript(what: string) {
  if (running) return
  throw new Error(`${what} only works in a script: yield ${what === 'wait()' ? 'wait(30)' : what} inside a function* started with start().`)
}

/**
 * Waits `count` updates (60 per second); `wait()` waits for the next one. An actor's script
 * counts only the updates in which it ran: not the ones it spent frozen. `wait(0)` does not
 * wait: the script goes on at once (a computed delay that reached 0).
 */
export function wait(count = 1): Waitable {
  checkInScript('wait()')
  // The next update, the most common wait by far: one object for all (it keeps no state).
  if (count === 1) return NEXT_UPDATE
  if (count === 0) return GO_ON
  if (!Number.isInteger(count) || count < 0) throw new Error(`wait(${count}): wait(n) takes a whole number of updates, 0 or more (Math.round a computed one).`)
  return new WaitUpdates(count)
}

/**
 * Waits until the button is pressed: a new press, after the wait started (the press that
 * started a conversation never also skips its first line). The script takes the press: the
 * actors don't see it (`input.pressed` is false), and neither does another script waiting for
 * that button. One press does one thing.
 */
export function press(button: Button): Waitable {
  return pressOf(input, button, '')
}

/** A wait for a press of one player's button (`player.press`): `name` says whose, for `lucarne.scripts()`. */
export function pressOf(who: Input, button: Button, name: string): Waitable {
  checkInScript('press()')
  return new WaitPress(button, who, name)
}

/**
 * Waits until a finger touches the screen, or the mouse clicks, inside `area` (on the screen,
 * in game pixels: `ui()`'s coordinates), or anywhere without one, and gives that pointer:
 * `const finger = yield* tap(PLAY)`. Like `press`, a new touch, after the wait started, and the
 * script takes it: `pointer.pressed` is false for it, so the tap that opens a menu does not
 * also walk the hero there. The pointer stays the same object while it touches (`down`).
 */
export function* tap(area?: ScreenArea): Script<Pointer> {
  return yield* tapOf(input, area, '')
}

/** A wait for a tap of one player's (`player.tap`): `name` says whose, for `lucarne.scripts()`. */
export function* tapOf(who: Input, area: ScreenArea | undefined, name: string): Script<Pointer> {
  checkInScript('tap()')
  if (area !== undefined) {
    const ok = area !== null && typeof area === 'object' && [area.x, area.y, area.width, area.height].every(Number.isFinite)
    if (!ok) throw new Error(`tap(${describeValue(area)}): an area of the screen, in game pixels: tap({ x: 8, y: 8, width: 40, height: 16 }), or tap() for anywhere.`)
  }
  const w = new WaitTap(who, area ?? null, name)
  yield w
  return w.pointer!
}

/**
 * Waits until `condition()` is true, checked at the start of each later update, at the
 * script's turn. The condition only reads: changing the game in it throws.
 */
export function until(condition: () => boolean): Waitable {
  checkInScript('until()')
  if (typeof condition !== 'function') throw new Error('until() takes a function: until(() => this.ready).')
  return new WaitUntil(condition)
}

/** Something that happens: `emit()` it, and the scripts that yield it wake at the next update. */
export class Signal extends Waiting {
  /** The scripts waiting on it (their `n` is the update it was emitted in, or -1). */
  private readonly waiters = new Set<Task>()

  /**
   * Says it happened: the scripts waiting on it wake at the start of the next update, never
   * during this one. It carries no value: events say that something happened, the state says what.
   */
  emit(): void {
    checkChange('emit()')
    const now = currentUpdate()
    for (const t of this.waiters) if (t.n < 0) t.n = now
  }

  /** @internal */
  begin(t: Task) {
    t.n = -1
    this.waiters.add(t)
  }
  /** @internal */
  ready(t: Task) {
    return t.n >= 0 && t.n < currentUpdate()
  }
  /** @internal */
  end(t: Task) {
    this.waiters.delete(t)
  }
  /** @internal */
  label() {
    return 'signal'
  }
}

/** A new signal: usually a field of a service or an actor. */
export function signal(): Signal {
  const p = currentPhase()
  if (p === 'draw' || p === 'ui') throw new Error('signal() during draw: draw() and ui() only draw. Make it a field.')
  return new Signal()
}

// --- Freezing --------------------------------------------------------------------

/** Sets `game.frozen` for the wake phase (world.ts keeps the actors' clocks). */
export function setAllFrozen(on: boolean) {
  allFrozen = on
}

/** Is `game.frozen` on? */
export function isAllFrozen() {
  return allFrozen
}

/** Are this owner's scripts skipped now (a frozen actor)? */
function held(o: OwnerState) {
  return o.kind === 'actor' && (allFrozen || o.frozen)
}

// --- Restart --------------------------------------------------------------------

/** `game.restart()`: ends the calling script now, and the update with it. */
export function askRestart(): never {
  if (!running || currentPhase() !== 'update') throw new Error('game.restart() works in a script, once the game has started (not in create()).')
  restartAsked = true
  throw RESTART
}

/** Was `game.restart()` called (the runner then starts the game again)? */
export function restartWanted() {
  return restartAsked
}

// --- Waking ---------------------------------------------------------------------

/**
 * The wake phase of an update (see engine.ts): resumes, one at a time, every script whose
 * wait is over, in the order they started waiting. Scripts waiting for a press go first, and
 * take it. A frozen actor's scripts are skipped (they keep their place): an actor frozen
 * during the phase is skipped from then on.
 *
 * Returns false when `game.restart()` ended the update.
 */
export function wakeScripts(): boolean {
  const list = waiting
  waiting = []
  const last = seq
  try {
    // Presses and taps first, so that the script that waits for one takes it.
    if (pressWaits > 0) for (const t of list) {
      if (t.done || t.seq > last || t.wait!.what !== PRESS) continue
      if (held(t.owner)) continue
      const w = t.wait as Taking
      if (!w.ready(t)) continue
      w.take()
      resume(t)
    }
    for (const t of list) {
      if (t.done || t.seq > last) continue
      if (held(t.owner)) continue
      const w = t.wait!
      if (w.what === UPDATES) {
        // Inlined: most scripts wait on updates, and this runs for each of them every update.
        if (t.owner.clock() < t.n) continue
        t.wait = null
        run(t, undefined, false)
        continue
      }
      if (w.what === PRESS) continue
      if (!w.ready(t)) continue
      resume(t)
    }
  } catch (err) {
    if (err === RESTART) return false
    throw err
  } finally {
    // The ones still waiting keep their place, before the ones that waited again meanwhile.
    const kept = list.filter((t) => !t.done && t.seq <= last && t.wait !== null)
    waiting = kept.length ? kept.concat(waiting) : waiting
  }
  return true
}

function resume(t: Task) {
  const w = t.wait!
  if (w.what === PRESS) pressWaits--
  w.end(t)
  t.wait = null
  run(t, undefined, false)
}

/** What each script waits on, in the order they wake: for the AI handle. */
export function waitingScripts(): { by: string; waiting: string }[] {
  return waiting.filter((t) => !t.done && t.wait).map((t) => ({ by: t.owner.label(), waiting: t.wait!.label(t) }))
}

/** How many times the scripts were forgotten: a wait settled from outside (see net.ts) finds its world gone. */
let generation = 0

/** @internal The scripts' world now: it changes when they are all forgotten (a new game, a restart). */
export function scriptsGeneration() {
  return generation
}

/** Forgets every script, without running their finally blocks: the world is thrown away. */
export function resetScripts() {
  generation++
  inert = false
  waiting = []
  seq = 0
  pressWaits = 0
  allFrozen = false
  restartAsked = false
  running = null
  context = null
  startedGenerators = new WeakSet()
}

/** A value, for an error. */
export function describeValue(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'function') return `the function ${v.name || '(anonymous)'}`
  if (v === null || typeof v !== 'object') return String(v)
  return v.constructor?.name ? `a ${v.constructor.name}` : 'an object'
}
