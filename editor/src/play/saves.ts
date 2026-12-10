// Where a game's saves are kept between plays (see runtime/saves.ts): IndexedDB, one store per
// game, named after it. Never in the game folder, never synced: a save is the player's, not the
// game's. Each key is written in a transaction of its own, so a write cut short (the browser
// closing) leaves the save before it.

import type { SaveStore } from '../../../runtime/saves'

const STORE = 'saves'

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

/** The saves of the game named `game`: the database `lucarne-saves:<game>`. */
export class IndexedSaves implements SaveStore {
  private db: Promise<IDBDatabase> | null = null

  constructor(private readonly game: string) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open(`lucarne-saves:${this.game}`, 1)
      r.onupgradeneeded = () => r.result.createObjectStore(STORE)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    return this.db
  }

  async load(): Promise<Map<string, string>> {
    const db = await this.open()
    const tx = db.transaction(STORE, 'readonly')
    const store = tx.objectStore(STORE)
    const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())])
    return new Map(keys.map((k, i) => [String(k), String(values[i])]))
  }

  async write(key: string, json: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(json, key)
    await done(tx)
  }

  async remove(key: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(key)
    await done(tx)
  }
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('The save was cut short.'))
  })
}
