// A game folder in memory, as the editor's storage: it refuses a write over a version it
// does not replace, as the server does, and tells of every change, its own writes too.
// `outside` is another app (an AI, git) changing a file.

import { withoutGroup } from '../server/layout.mjs'
import { ChangedOnDisk, versionOf, type Base, type Storage } from '../editor/src/storage'

const enc = new TextEncoder()
const dec = new TextDecoder()

export class MemoryStorage implements Storage {
  readonly kind: Storage['kind'] = 'server'
  readonly label = 'memory'
  files = new Map<string, Uint8Array>()
  private listeners: ((path: string, version: string | null) => void)[] = []

  constructor(files: Record<string, string | Uint8Array> = {}) {
    for (const [p, t] of Object.entries(files)) this.files.set(p, typeof t === 'string' ? enc.encode(t) : t)
  }

  async read(path: string) {
    return this.files.get(path) ?? null
  }

  async readAll(dir: string) {
    return new Map((await this.list(dir)).map((name) => [name, this.files.get(dir ? `${dir}/${name}` : name)!]))
  }

  async write(path: string, data: Uint8Array, base?: Base) {
    this.check(path, base)
    this.files.set(path, data)
    this.tell(path)
  }

  async list(dir: string) {
    const prefix = dir ? `${dir}/` : ''
    const names = [...this.files.keys()].filter((p) => p.startsWith(prefix) && !withoutGroup(p).slice(prefix.length).includes('/')).map((p) => p.slice(prefix.length))
    // Those of the groups of a folder of the board come after its own, as the server lists them.
    return [...names.filter((n) => !n.includes('/')).sort(), ...names.filter((n) => n.includes('/')).sort()]
  }

  async remove(path: string, base?: Base) {
    this.check(path, base)
    this.files.delete(path)
    this.tell(path)
  }

  watch(listener: (path: string, version: string | null) => void) {
    this.listeners.push(listener)
  }

  /** Another app writes the file (null: removes it). */
  outside(path: string, text: string | null) {
    if (text === null) this.files.delete(path)
    else this.files.set(path, enc.encode(text))
    this.tell(path)
  }

  /** Every file, as text. */
  text(): Record<string, string> {
    return Object.fromEntries([...this.files].map(([p, d]) => [p, dec.decode(d)]))
  }

  /** A file as text, null when there is none. */
  file(path: string) {
    const data = this.files.get(path)
    return data ? dec.decode(data) : null
  }

  private check(path: string, base: Base) {
    if (base === undefined) return
    const data = this.files.get(path)
    if ((data ? versionOf(data) : null) !== base) throw new ChangedOnDisk(path)
  }

  /** As the server does: a moment later, with the version the file has then. */
  private tell(path: string) {
    setTimeout(() => {
      const data = this.files.get(path)
      for (const listener of this.listeners) listener(path, data ? versionOf(data) : null)
    }, 0)
  }
}
