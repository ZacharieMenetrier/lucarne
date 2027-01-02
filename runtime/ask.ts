// Asking an actor or a service that lives on another machine.
//
// Online every actor lives on one machine (world.ts, "Where an actor lives"), and the services
// live on the server. Anything can be read anywhere: every machine has a copy. Only the machine
// a thing lives on changes it. So a script that wants another's thing changed asks it, by one
// of its own methods, and the thing deals with it at home:
//
//   for (const enemy of this.touching(Enemy)) ask(enemy).hurt(2)   // enemy.ts: hurt(by: number) { … }
//
//   const opened = yield* ask(door).open(this.key)                 // waits for the answer
//
// The method runs on the machine the thing lives on, in one of its updates, with the values
// given (plain values, actors, players, sprites, sounds: what a field can hold and send). A
// method that is a script (`*stun()`) is started there as the thing's own. What it returns
// comes back for a script that waits for it with `yield*`; asking without waiting sends and
// goes on. Something that lives on this machine is simply called, at once: a game that is not
// online, or a hero asking its own bullet, pays nothing. Something removed before the question
// got there answers `undefined`.
//
// net/net.ts carries the questions and the answers between the machines (`setAskCarrier`),
// each exactly once and in order, whatever the connection loses.

import { checkChange } from './phase'
import { Waiting, engineState, isGenerator, startScript, type OwnerState, type Script } from './scripts'
import { Service, serviceName } from './services'
import { valueFrom, valueText } from './net/state'
import { Actor, actorNumbered, machineHere, nameOf, trackOf } from './world'

/** What `ask(thing).method()` gives: `yield*` it to wait for what the method returned. */
export interface Answer<R> {
  [Symbol.iterator](): Script<R>
}

/** The methods of an actor or a service, as asked: each gives an `Answer` of what it returns (a script's, what the script returns). */
export type Asking<T> = {
  readonly [K in keyof T as T[K] extends (...args: never[]) => unknown ? K : never]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Answer<R extends Generator<unknown, infer V, unknown> ? V : R> : never
}

/** Waits for an answer from another machine. */
class Reply extends Waiting implements Answer<unknown> {
  settled = false
  value: unknown
  constructor(private readonly name: string) {
    super()
  }
  ready() {
    return this.settled
  }
  label() {
    return this.name
  }
  *[Symbol.iterator](): Script<unknown> {
    if (!this.settled) yield this
    return this.value
  }
}

/** An answer that is there already: the thing lives here. */
class Given implements Answer<unknown> {
  constructor(private readonly value: unknown) {}
  // eslint-disable-next-line require-yield
  *[Symbol.iterator](): Script<unknown> {
    return this.value
  }
}

/**
 * Takes a question to the machine `lives` (0: the server): `ref` names the thing, `args` are
 * the values, both as text; `done` gets the answer, as text, when it comes.
 */
export type AskCarrier = (lives: number, ref: string, method: string, args: string, done: (value: string) => void) => void

let carrier: AskCarrier | null = null

/** @internal Sets what carries questions to other machines (net/net.ts), or null: not online. */
export function setAskCarrier(c: AskCarrier | null) {
  carrier = c
}

/** The methods the engine gives every actor and service: never asked (a game's own methods are). */
const ENGINE = new Set<string>(['constructor', 'create', 'draw', 'ui', 'preview', 'gizmos'])

function ownerOf(thing: Actor | Service): OwnerState {
  return thing instanceof Actor ? trackOf(thing) : (thing as unknown as Record<symbol, OwnerState>)[engineState]
}

function labelOf(thing: Actor | Service): string {
  return thing instanceof Actor ? nameOf(thing) : `service ${serviceName(thing)}`
}

/** The machine a thing lives on. */
function livesOn(thing: Actor | Service): number {
  return thing instanceof Actor ? trackOf(thing).lives : 0
}

/** Is `method` one of the game's own methods of `thing` (not a field, not the engine's)? */
function isOwnMethod(thing: Actor | Service, method: string): boolean {
  if (ENGINE.has(method) || typeof (thing as unknown as Record<string, unknown>)[method] !== 'function') return false
  for (let proto = Object.getPrototypeOf(thing); proto && proto !== Actor.prototype && proto !== Service.prototype; proto = Object.getPrototypeOf(proto)) {
    if (Object.prototype.hasOwnProperty.call(proto, method)) return true
  }
  return false
}

/** Calls the method, here, and gives `done` what it returns (a script: started as the thing's own, and what it returns when it ends). */
function call(thing: Actor | Service, method: string, args: unknown[], done: (value: unknown) => void) {
  const out = (thing as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args)
  if (!isGenerator(out)) return done(out)
  startScript(
    ownerOf(thing),
    (function* () {
      done(yield* out as Script<unknown>)
    })(),
  )
}

/**
 * Asks an actor or a service to do something, by one of its own methods: it runs where the
 * thing lives (see the top of this file). `yield*` what it gives to wait for the answer.
 *
 *   ask(enemy).hurt(2)
 *   const opened = yield* ask(door).open(this.key)
 */
export function ask<T extends Actor | Service>(thing: T): Asking<T> {
  if (!(thing instanceof Actor) && !(thing instanceof Service)) throw new Error(`ask(${String(thing)}): an actor or a service.`)
  return new Proxy({} as Asking<T>, {
    get: (_, name) => {
      const method = String(name)
      if (!isOwnMethod(thing, method)) throw new Error(`ask(${labelOf(thing)}).${method}(): ${labelOf(thing)} has no method ${method}() of its own. What is asked is a method written in its class.`)
      return (...args: unknown[]): Answer<unknown> => {
        checkChange(`ask().${method}()`)
        const lives = livesOn(thing)
        const gone = thing instanceof Actor && trackOf(thing).removed
        if (gone) return new Given(undefined)
        if (lives === machineHere() || !carrier) {
          let answer: Answer<unknown> | null = null
          const reply = new Reply(`ask().${method}()`)
          call(thing, method, args, (value) => {
            reply.settled = true
            reply.value = value
            answer ??= new Given(value)
          })
          // A script that has not ended yet: its answer is waited for like one from far away.
          return answer ?? reply
        }
        const what = `ask(${labelOf(thing)}).${method}()`
        const ref = valueText(thing, what)
        const sent = valueText(args, `What ${what} is given`)
        const reply = new Reply(`ask().${method}()`)
        carrier(lives, ref, method, sent, (text) => {
          reply.settled = true
          try {
            reply.value = valueFrom(JSON.parse(text), { actor: actorNumbered })
          } catch {
            reply.value = undefined
          }
        })
        return reply
      }
    },
  })
}

/** What answers `undefined`, as text. */
export const NO_ANSWER = '{"$":"u"}'

/**
 * @internal Where the thing a question names lives: a machine's number, or null when it is
 * not there (removed, or never sent here). What another machine sends is checked.
 */
export function askedWhere(ref: string): number | null {
  const thing = thingOf(ref)
  return thing ? livesOn(thing) : null
}

function thingOf(ref: string): Actor | Service | null {
  try {
    const thing = valueFrom(JSON.parse(ref), { actor: actorNumbered })
    if (thing instanceof Actor) return trackOf(thing).removed ? null : thing
    return thing instanceof Service ? thing : null
  } catch {
    return null
  }
}

/**
 * @internal A question from another machine, for something that lives here: the method runs
 * now (in an update), and `done` gets its answer as text. Another machine may send anything:
 * what names nothing here, or no method of the game's, answers `undefined`; an answer that
 * cannot be sent stops the game, naming the method (it is the game's mistake).
 */
export function answerAsk(ref: string, method: string, args: string, done: (value: string) => void) {
  const thing = thingOf(ref)
  let values: unknown
  try {
    values = valueFrom(JSON.parse(args), { actor: actorNumbered })
  } catch {
    values = null
  }
  if (!thing || livesOn(thing) !== machineHere() || typeof method !== 'string' || !isOwnMethod(thing, method) || !Array.isArray(values)) return done(NO_ANSWER)
  call(thing, method, values, (value) => done(valueText(value, `What ${labelOf(thing)}.${method}() returns`)))
}
