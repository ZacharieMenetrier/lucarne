// Saves: what a game keeps between plays. A key and a JSON value, nothing else:
//
//   saves.write('slot1', { coins: 12, opened: ['k3f9a2x1'], at: { x: 40, y: 96 } })
//   saves.read('slot1')      // that value (a copy), or null
//   saves.list()             // ['settings', 'slot1'], sorted
//   saves.remove('slot1')
//
// The engine never looks inside a value: slots, autosaves and format versions are the game's
// (a game that changes its save format stores a `version` and converts old saves itself).
//
// Synchronous: every save of the game is loaded before its code runs, so `read` returns at
// once. `write` and `remove` change memory now (a `read` right after sees it) and are kept in
// the background by the store the editor gives (IndexedDB, one store per game, never in the
// game folder, never synced). A store that fails (full, denied) does not stop the game:
// memory keeps the value, and the editor says so.

import { checkChange, refusal, currentPhase } from './phase'
import { engineState } from './scripts'

/** Where saves are kept between plays: the editor's IndexedDB, or memory (node, tests). */
export interface SaveStore {
  /** Every save, as JSON text, by key. */
  load(): Promise<Map<string, string>>
  /** Keeps a save (all of it or nothing: a write cut short leaves the one before). */
  write(key: string, json: string): Promise<void>
  remove(key: string): Promise<void>
}

/** Saves kept in memory only: for node, and as long as no store is given. */
export class MemoryStore implements SaveStore {
  readonly data = new Map<string, string>()
  async load() {
    return new Map(this.data)
  }
  async write(key: string, json: string) {
    this.data.set(key, json)
  }
  async remove(key: string) {
    this.data.delete(key)
  }
}

let store: SaveStore = new MemoryStore()
/** Every save, as JSON text: what `read` copies from. */
let memory = new Map<string, string>()
/** Told when the store fails, to show it (the game goes on). */
let onFailure: (err: unknown) => void = (err) => console.error(err)

/** The largest value, as JSON text. */
const MAX_BYTES = 1024 * 1024
const MAX_KEY = 64

/**
 * Loads every save from a store, before the game's code runs (see engine.ts). `failed` is told
 * when the store cannot keep a write.
 */
export async function openSaves(s: SaveStore, failed?: (err: unknown) => void) {
  store = s
  if (failed) onFailure = failed
  memory = await s.load()
}

function checkKey(key: unknown) {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY) {
    throw new Error(`A save's key is text, 1 to ${MAX_KEY} characters, not ${JSON.stringify(key) ?? String(key)}.`)
  }
}

export const saves = {
  /** The value saved under `key` (a copy: changing it changes no save), or null. */
  read(key: string): unknown {
    checkKey(key)
    const json = memory.get(key)
    return json === undefined ? null : JSON.parse(json)
  },

  /**
   * Saves a value under `key`, replacing what was there. Only plain JSON goes in (objects,
   * lists, text, finite numbers, true and false, null): anything that would not come back the
   * same throws. Save an actor's id, not the actor.
   */
  write(key: string, value: unknown): void {
    checkWriting('saves.write()')
    checkKey(key)
    checkJson(value, `saves.write(${JSON.stringify(key)})`, '')
    const json = JSON.stringify(value)
    if (new TextEncoder().encode(json).length > MAX_BYTES) throw new Error(`saves.write(${JSON.stringify(key)}): a save is 1 MB at most once written as JSON.`)
    memory.set(key, json)
    store.write(key, json).catch(onFailure)
  },

  /** Every key saved, sorted. */
  list(): string[] {
    return [...memory.keys()].sort()
  },

  /** Removes the save under `key` (nothing when there is none). */
  remove(key: string): void {
    checkWriting('saves.remove()')
    checkKey(key)
    if (!memory.delete(key)) return
    store.remove(key).catch(onFailure)
  },
}

function checkWriting(what: string) {
  const p = currentPhase()
  if (p === 'draw' || p === 'ui' || p === 'condition' || p === 'top-level' || p === 'picture') throw new Error(refusal(what))
  checkChange(what)
}

/**
 * Throws unless `v` comes back the same from JSON, saying where in it (`at` the path so far,
 * `inside` the objects holding it, to find one that holds itself).
 */
function checkJson(v: unknown, where: string, at: string, inside: object[] = []) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`${where}${at}: ${v} would not come back from a save: finite numbers only.`)
    return
  }
  if (typeof v !== 'object') {
    throw new Error(`${where}${at}: ${typeof v === 'function' ? 'a function' : String(v)} cannot be saved: only objects, lists, text, numbers, true, false and null.`)
  }
  if (engineState in v) throw new Error(`${where}${at}: save the actor's id, not the actor (a service is never saved: save its values).`)
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== Array.prototype) {
    throw new Error(`${where}${at}: ${proto?.constructor?.name ? `a ${proto.constructor.name}` : 'an object without prototype'} cannot be saved: only plain objects and lists.`)
  }
  if (inside.includes(v)) throw new Error(`${where}${at}: it contains itself.`)
  const within = [...inside, v]
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      if (!(i in v)) throw new Error(`${where}${at}: a list with holes would come back with nulls.`)
      checkJson(v[i], where, `${at}[${i}]`, within)
    }
    return
  }
  for (const [k, x] of Object.entries(v)) {
    if (x === undefined) throw new Error(`${where}${at}.${k}: undefined would not come back from a save. Use null.`)
    checkJson(x, where, `${at}.${k}`, within)
  }
}

/** Every save, as values: for the AI handle. */
export function allSaves(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of [...memory.keys()].sort()) out[key] = JSON.parse(memory.get(key)!)
  return out
}

/** Sets or removes saves from outside the game (the AI handle, the editor's Saves menu). */
export const savesFromOutside = {
  set(key: string, value: unknown) {
    checkKey(key)
    checkJson(value, `saves.set(${JSON.stringify(key)})`, '')
    const json = JSON.stringify(value)
    memory.set(key, json)
    return store.write(key, json)
  },
  remove(key: string) {
    memory.delete(key)
    return store.remove(key)
  },
  async clear() {
    const keys = [...memory.keys()]
    memory.clear()
    await Promise.all(keys.map((k) => store.remove(k)))
  },
}
