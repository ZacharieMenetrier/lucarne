// The game's working copy, seen as a small file system.
//
// - With the local server (`lucarne dev`): it reads and writes the real folder.
// - Without one: the browser's private file system (OPFS).
//
// Paths are relative to the game root, separated by "/": "sprites/hero.png".
//
// Other apps change the folder while the editor is open (an AI, git, the editor in another
// window). So a write or a removal can say the version of the file it replaces (`base`, a
// `versionOf` its bytes, or null: there should be none). When the file is another one by
// then, nothing is written and it throws `ChangedOnDisk`: the editor never replaces what it
// has not seen. `watch` hears of the changes as they happen.

import { GROUP_FOLDERS, SHADERS_DIR, groupIn } from '../../server/layout.mjs'
import { versionOf } from '../../server/version.mjs'

export { versionOf }

/** What a write replaces: a file's version, null for no file, undefined for whatever is there. */
export type Base = string | null | undefined

export interface Storage {
  /** The local server, the browser's own files, or a game's web build (player.ts: read only). */
  readonly kind: 'server' | 'opfs' | 'build'
  /** Name shown in the interface. */
  readonly label: string
  /** Writes and removals throw: a web build, and the editor opened with ?play (`playOnly`). */
  readonly readOnly?: boolean
  read(path: string): Promise<Uint8Array | null>
  /** Every file `list` gives, by name, in one read: one request on Mac instead of one per
   * file, for what reads a whole folder (opening the board, playing). */
  readAll(dir: string): Promise<Map<string, Uint8Array>>
  write(path: string, data: Uint8Array, base?: Base): Promise<void>
  /** Names of the files (not folders) directly inside `dir`, and in a folder of the board, those
   * of its groups after them ("farm/cow.png", see GROUP_FOLDERS in server/layout.mjs). */
  list(dir: string): Promise<string[]>
  remove(path: string, base?: Base): Promise<void>
  /** Calls `listener` with each file of the game folder that changes, whoever changed it (the
   * editor's own writes too), with its version (null: removed). Only the local server does. */
  watch(listener: (path: string, version: string | null) => void): void
}

/** A write or a removal was refused: the file is not the version it replaces any more. */
export class ChangedOnDisk extends Error {
  constructor(readonly path: string) {
    super(`${path} changed on disk`)
  }
}

const decoder = new TextDecoder()

export async function readText(storage: Storage, path: string): Promise<string | null> {
  const data = await storage.read(path)
  return data ? decoder.decode(data) : null
}

export function splitPath(path: string): string[] {
  const parts = path.split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`Invalid path: ${path}`)
  }
  return parts
}

// ---------------------------------------------------------------------------
// Local server

/**
 * Requests to the server run this many at a time; the others wait their turn. Opening a
 * game reads every file at once, and a browser asked for thousands of requests together
 * refuses some (Chromium: ERR_INSUFFICIENT_RESOURCES) instead of queueing them. It talks to
 * one server over a handful of connections anyway, so waiting here costs no time.
 */
const MAX_REQUESTS = 16

let running = 0
const waiting: (() => void)[] = []

/** Runs a request once fewer than MAX_REQUESTS are under way, body included. */
async function request<T>(run: () => Promise<T>): Promise<T> {
  if (running < MAX_REQUESTS) running++
  else await new Promise<void>((go) => waiting.push(go))
  try {
    return await run()
  } finally {
    // The slot goes straight to the next request waiting, so none can take it in between.
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

class ServerStorage implements Storage {
  readonly kind = 'server'
  constructor(readonly label: string) {}

  private url(route: string, key: string, value: string) {
    return `/__lucarne/${route}?${key}=${encodeURIComponent(value)}`
  }

  read(path: string) {
    return request(async () => {
      const res = await fetch(this.url('fs', 'path', path), { cache: 'no-store' })
      if (res.status === 404) return null
      await check(res)
      return new Uint8Array(await res.arrayBuffer())
    })
  }

  readAll(dir: string) {
    return request(async () => {
      const res = await fetch(this.url('files', 'dir', dir), { cache: 'no-store' })
      await check(res)
      return unpackFiles(new Uint8Array(await res.arrayBuffer()))
    })
  }

  write(path: string, data: Uint8Array, base?: Base) {
    return request(async () => {
      const res = await fetch(this.url('fs', 'path', path), {
        method: 'PUT',
        body: data as BodyInit,
        headers: { 'Content-Type': 'application/octet-stream', ...baseHeader(base) },
      })
      await check(res, path)
    })
  }

  list(dir: string) {
    return request(async () => {
      const res = await fetch(this.url('list', 'dir', dir), { cache: 'no-store' })
      await check(res)
      return (await res.json()) as string[]
    })
  }

  remove(path: string, base?: Base) {
    return request(async () => {
      await check(await fetch(this.url('fs', 'path', path), { method: 'DELETE', headers: baseHeader(base) }), path)
    })
  }

  watch(listener: (path: string, version: string | null) => void) {
    // The server sends the changes over Vite's websocket (server/fs-plugin.mjs): it is open
    // already, takes none of the few connections a browser allows a server, and when the
    // server restarts Vite reloads the page, so no change is missed in between.
    import.meta.hot?.on('lucarne:change', (e: { path: string; version: string | null }) => listener(e.path, e.version))
  }
}

/** X-Lucarne-Base, as the server reads it (server/fs-plugin.mjs). */
function baseHeader(base: Base): Record<string, string> {
  return base === undefined ? {} : { 'X-Lucarne-Base': base ?? '-' }
}

async function check(res: Response, path?: string) {
  if (res.status === 409 && path) throw new ChangedOnDisk(path)
  if (!res.ok) throw new Error((await res.text()) || `Error ${res.status}`)
}

/** Reads the server's many-files response (server/fs-plugin.mjs, sendFiles). The files are
 * views into the response, not copies. */
export function unpackFiles(body: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  const length = view.getUint32(0)
  const { names, sizes } = JSON.parse(decoder.decode(body.subarray(4, 4 + length))) as { names: string[]; sizes: number[] }
  const files = new Map<string, Uint8Array>()
  let at = 4 + length
  names.forEach((name, i) => {
    files.set(name, body.subarray(at, at + sizes[i]))
    at += sizes[i]
  })
  return files
}

// ---------------------------------------------------------------------------
// OPFS (the browser's private file system)

class OpfsStorage implements Storage {
  readonly kind = 'opfs'
  readonly label = 'Browser (offline)'

  constructor(
    private readonly projectDir: string,
    private readonly root: FileSystemDirectoryHandle,
  ) {}

  static async open(projectDir: string) {
    const opfs = await navigator.storage.getDirectory()
    const root = await opfs.getDirectoryHandle(projectDir, { create: true })
    // Asks the browser not to evict this data.
    navigator.storage.persist?.().catch(() => {})
    return new OpfsStorage(projectDir, root)
  }

  private async dir(parts: string[], create: boolean) {
    let dir = this.root
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create })
    return dir
  }

  async read(path: string) {
    const parts = splitPath(path)
    try {
      const dir = await this.dir(parts.slice(0, -1), false)
      const file = await (await dir.getFileHandle(parts.at(-1)!)).getFile()
      return new Uint8Array(await file.arrayBuffer())
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async readAll(dirPath: string) {
    const names = await this.list(dirPath)
    const files = await Promise.all(names.map((name) => this.read(`${dirPath}/${name}`)))
    return new Map(names.flatMap((name, i) => (files[i] ? [[name, files[i]] as const] : [])))
  }

  async write(path: string, data: Uint8Array, base?: Base) {
    await this.checkBase(path, base)
    const parts = splitPath(path)
    const dir = await this.dir(parts.slice(0, -1), true)
    const handle = await dir.getFileHandle(parts.at(-1)!, { create: true })
    if ('createWritable' in handle) {
      const writable = await handle.createWritable()
      await writable.write(data as FileSystemWriteChunkType)
      await writable.close()
    } else {
      // Older Safari: writing is only available inside a worker.
      await workerWrite(this.projectDir, path, data)
    }
  }

  async list(dirPath: string) {
    try {
      const dir = await this.dir(dirPath === '' ? [] : splitPath(dirPath), false)
      const names: string[] = []
      const inside: string[] = []
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'file') names.push(name)
        else if (dirPath.split('/')[0] === SHADERS_DIR || (GROUP_FOLDERS.includes(dirPath) && groupIn(`${dirPath}/${name}/-`))) {
          inside.push(...(await this.list(`${dirPath}/${name}`)).map((n) => `${name}/${n}`))
        }
      }
      return [...names.sort(), ...inside.sort()]
    } catch (err) {
      if (isNotFound(err)) return []
      throw err
    }
  }

  /** Another window of the editor may have written the file since (the only other writer
   * here): the same refusal as the server's. */
  private async checkBase(path: string, base: Base) {
    if (base === undefined) return
    const data = await this.read(path)
    if ((data ? versionOf(data) : null) !== base) throw new ChangedOnDisk(path)
  }

  /** No other app writes the browser's files: nothing changes but what the editor writes, and
   * tells its pages itself (project.ts, `putOutside`). */
  watch() {}

  async remove(path: string, base?: Base) {
    await this.checkBase(path, base)
    const parts = splitPath(path)
    try {
      const dir = await this.dir(parts.slice(0, -1), false)
      await dir.removeEntry(parts.at(-1)!)
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
    // A group's folder goes with its last file (a folder that holds something is not removed).
    if (groupIn(path) && GROUP_FOLDERS.includes(parts[0])) await this.dir([parts[0]], false).then((dir) => dir.removeEntry(parts[1])).catch(() => {})
  }
}

function isNotFound(err: unknown) {
  return err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError')
}

const WORKER_SOURCE = `
onmessage = async (e) => {
  const { id, projectDir, parts, data } = e.data
  try {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(projectDir, { create: true })
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true })
    const file = await dir.getFileHandle(parts[parts.length - 1], { create: true })
    const access = await file.createSyncAccessHandle()
    access.truncate(0)
    access.write(data, { at: 0 })
    access.flush()
    access.close()
    postMessage({ id })
  } catch (err) {
    postMessage({ id, error: String(err) })
  }
}`

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>()

function workerWrite(projectDir: string, path: string, data: Uint8Array): Promise<void> {
  if (!worker) {
    worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' })))
    worker.onmessage = (e: MessageEvent<{ id: number; error?: string }>) => {
      const p = pending.get(e.data.id)
      pending.delete(e.data.id)
      if (e.data.error) p?.reject(new Error(e.data.error))
      else p?.resolve()
    }
  }
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    worker!.postMessage({ id, projectDir, parts: splitPath(path), data })
  })
}

// ---------------------------------------------------------------------------

/**
 * `storage`, read only: what ?play plays from. An AI plays the game at ?play while the person
 * draws and the AI writes: a page that played and also edited would hold a copy of every
 * file, and could save one over theirs. So ?play writes nothing, ever, and loudly.
 */
export function playOnly(storage: Storage): Storage {
  const refuse = (path: string): never => {
    throw new Error(`?play only plays the game, it writes no file (${path}): open the editor without ?play to change it.`)
  }
  return {
    kind: storage.kind,
    label: storage.label,
    readOnly: true,
    read: (path) => storage.read(path),
    readAll: (dir) => storage.readAll(dir),
    list: (dir) => storage.list(dir),
    write: async (path) => refuse(path),
    remove: async (path) => refuse(path),
    watch: (listener) => storage.watch(listener),
  }
}

/**
 * Picks the storage: the local server if it answers, otherwise OPFS.
 * `?storage=opfs` in the URL forces OPFS (handy for testing on Mac).
 */
export async function openStorage(): Promise<Storage> {
  const forced = new URLSearchParams(location.search).get('storage')
  if (forced !== 'opfs') {
    try {
      const res = await fetch('/__lucarne/info', { cache: 'no-store' })
      if (res.ok && res.headers.get('Content-Type')?.includes('json')) {
        const info = (await res.json()) as { name: string }
        return new ServerStorage(info.name)
      }
    } catch {
      // No server: fall back to OPFS.
    }
  }
  if (!window.isSecureContext || !navigator.storage?.getDirectory) {
    throw new Error(
      'This browser does not allow local storage. Open the editor over HTTPS or on localhost.',
    )
  }
  return OpfsStorage.open('game')
}
