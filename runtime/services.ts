// Services: the game's singletons, its global state and behavior. One instance of each per
// Play, reached by class with `use()`, typed, never null:
//
//   // services/inventory.ts
//   export default class Inventory extends Service {
//     coins = 0
//     changed = signal()
//     add(n: number) { this.coins += n; this.changed.emit() }
//   }
//
//   // anywhere else
//   use(Inventory).add(1)
//
// A service is services/<name>.ts (in any folders inside), its default export extending Service. It has no position
// and is not in the world: `find` and `actorsIn` never see one. What it does over time is a
// script it starts. A service is never frozen: its scripts run while actors are
// (`game.frozen`), so a menu goes on behind which the world waits.
//
// The service named `game` (services/game.ts) is the only one that draws: its `draw()` is the
// ground under the maps, its `ui()` the one UI render. Other services expose their drawing as
// ordinary methods that `ui()` calls, so the order of the UI is the order of the calls.

import { blame, checkWorld, currentPhase } from './phase'
import { asOwner, engineState, startScript, type OwnerState, type ScriptHandle, type Task } from './scripts'
import { currentUpdate, time } from './time'

class ServiceState implements OwnerState {
  readonly kind = 'service'
  readonly frozen = false
  tasks: Task[] | null = null
  constructor(readonly name: string) {}
  clock() {
    return currentUpdate()
  }
  ticks() {
    return time.ticks
  }
  label() {
    return `service ${this.name}`
  }
}

/** The state a service's constructor takes (set just before `new`). */
let making: ServiceState | null = null

/**
 * A singleton of the game: extend it in services/<name>.ts, and reach it with `use()`. Its
 * `create()` runs once all services are built, before any placed actor exists.
 */
export abstract class Service {
  /** @internal */
  declare readonly [engineState]: ServiceState
  /** Services have no update(): start a script in create() (a loop with yield wait() runs every update). */
  declare update?: never

  /** Not called by the game: the engine builds every service when the game starts. */
  constructor() {
    const s = making
    if (!s) throw new Error(`never new: use(${new.target.name}) gives the one ${new.target.name}.`)
    making = null
    Object.defineProperty(this, engineState, { value: s })
  }

  /** Called once when the game starts, after every service is built and before the placed actors. */
  create?(): void

  /**
   * Starts a script owned by this service: it runs now, until its first `yield`. A service is
   * never frozen: its scripts run while the actors are.
   */
  start(script: Generator<unknown, unknown, unknown>): ScriptHandle {
    return startScript(this[engineState], script)
  }
}

type ServiceType = abstract new (...a: any) => Service

/** The classes of services/, by name, in file-name order. */
let classes = new Map<string, ServiceType>()
let names = new WeakMap<Function, string>()
/** The one instance of each, once built. */
let instances = new Map<Function, Service>()
/** For the editor's pictures: instances built without create(), thrown away at each refresh. */
let pictures = new Map<Function, Service>()
/** The services being built, innermost last: a `use()` cycle is found here. */
const building: Function[] = []

/** Called by `loadGame`: no service of an earlier run stays. */
export function resetServices() {
  classes = new Map()
  names = new WeakMap()
  instances = new Map()
  pictures = new Map()
  building.length = 0
}

/** The editor refreshes its pictures: their services are built again. */
export function resetPictureServices() {
  pictures = new Map()
}

/**
 * Registers the default export of each file of services/, by file name (see engine.ts), checking
 * each: a service class, with no update(), and draw() and ui() only on `game`.
 */
export function registerServices(found: Record<string, unknown>) {
  for (const name of Object.keys(found).sort()) {
    const Type = found[name]
    if (typeof Type !== 'function' || !(Type.prototype instanceof Service)) {
      throw new Error(`${name}.ts, in services/, must end with \`export default class … extends Service\`.`)
    }
    if ('update' in Type.prototype) {
      throw new Error(`${name}.ts: Services have no update(): start a script in create() (a loop with yield wait() runs every update).`)
    }
    if (name !== 'game' && ('draw' in Type.prototype || 'ui' in Type.prototype)) {
      throw new Error(`${name}.ts: only services/game.ts draws: add this to its ui(), as a method of ${Type.name} that ui() calls.`)
    }
    classes.set(name, Type as ServiceType)
    names.set(Type, name)
  }
}

/** The services' names, in file-name order. */
export function serviceNames(): string[] {
  return [...classes.keys()]
}

/** The one instance of the service `name`, if built. */
export function serviceNamed(name: string): Service | null {
  const Type = classes.get(name)
  return (Type && instances.get(Type)) ?? null
}

/**
 * The one instance of that service, built if needed. Throws for a class that is not a
 * service of the game, and at the top of a file (call it in a field or a method).
 *
 *   inventory = use(Inventory)
 */
export function use<T extends Service>(Type: abstract new (...a: any) => T): T {
  const p = currentPhase()
  if (p === 'top-level') throw new Error('use() at the top of a file: call it in a field or a method.')
  checkWorld('use()')
  const name = names.get(Type)
  if (!name) {
    throw new Error(`use(${Type?.name ?? Type}): not a service of the game. A service is services/<name>.ts, its default export extending Service.`)
  }
  const pool = p === 'picture' ? pictures : instances
  return (pool.get(Type) ?? build(Type, name, pool)) as T
}

function build(Type: ServiceType, name: string, pool: Map<Function, Service>): Service {
  if (building.includes(Type)) {
    const cycle = [...building.slice(building.indexOf(Type)), Type].map((t) => `${names.get(t)}.ts`)
    throw new Error(`${[...new Set(cycle)].join(' and ')} use each other while being constructed: call use() inside a method.`)
  }
  const s = new ServiceState(name)
  building.push(Type)
  try {
    making = s
    const instance = asOwner(s, () => new (Type as unknown as new () => Service)())
    pool.set(Type, instance)
    return instance
  } catch (err) {
    throw blame(err, s.label())
  } finally {
    making = null
    building.pop()
  }
}

/** Builds every service, in file-name order (step 4 of a game's start). */
export function buildServices() {
  for (const [name, Type] of classes) if (!instances.has(Type)) build(Type, name, instances)
}

/** Runs each service's `create()`, in file-name order (step 5). */
export function createServices() {
  for (const Type of classes.values()) {
    const s = instances.get(Type)!
    if (!s.create) continue
    try {
      asOwner(s[engineState], () => s.create!())
    } catch (err) {
      throw blame(err, s[engineState].label())
    }
  }
}

/** The service named `game`, which draws the ground and the UI, or null. */
export function gameService(): (Service & { draw?(): void; ui?(): void }) | null {
  return serviceNamed('game') as (Service & { draw?(): void; ui?(): void }) | null
}

/** @internal The name of a service (its file's), for what is sent online. */
export function serviceName(s: Service): string {
  return s[engineState].name
}

/**
 * @internal Every service anew, built and not created: a guest online shows the server's, whose
 * fields it is sent (see net/replica.ts).
 */
export function rebuildServices() {
  instances = new Map()
  buildServices()
}
