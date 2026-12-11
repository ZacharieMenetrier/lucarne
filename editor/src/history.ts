/**
 * The memory one history keeps its changes in, in bytes: past it, the oldest changes are
 * forgotten. A limit in bytes, not in steps: a step costs a few bytes on a small sprite, and
 * 8 MB on the largest map (two copies of its million cells), so no number of steps would hold on a tablet,
 * where Safari closes a tab that takes too much. 64 MB keeps a long session of drawing on a
 * game's usual sprites and maps, and still about eight strokes on the largest map. Each history
 * has its own (the board, the world, each song, each sound): the work on one page never
 * forgets another page's undo.
 */
export const UNDO_BYTES = 64 * 1024 * 1024

interface Kept<T> {
  change: T
  bytes: number
}

/**
 * Undo/redo for the length of the session, in UNDO_BYTES. `bytes` says what a change takes
 * in memory: an estimate, its copies of pixels and cells, as long as it grows with them.
 */
export class History<T> {
  private undos: Kept<T>[] = []
  private redos: Kept<T>[] = []

  constructor(private readonly bytes: (change: T) => number) {}

  /** Keeps a change, forgetting the oldest ones past UNDO_BYTES, but never the one just
   * made: one change bigger than all of it can still be undone. */
  push(change: T) {
    this.undos.push({ change, bytes: this.bytes(change) })
    this.redos = []
    let total = this.undos.reduce((sum, k) => sum + k.bytes, 0)
    let forget = 0
    while (total > UNDO_BYTES && forget < this.undos.length - 1) total -= this.undos[forget++].bytes
    if (forget) this.undos.splice(0, forget)
  }

  undo(): T | null {
    const k = this.undos.pop()
    if (!k) return null
    this.redos.push(k)
    return k.change
  }

  redo(): T | null {
    const k = this.redos.pop()
    if (!k) return null
    this.undos.push(k)
    return k.change
  }

  /** Rewrites every change; returning null drops it (renamed or deleted sprite). */
  rewrite(fn: (change: T) => T | null) {
    const map = (list: Kept<T>[]) =>
      list.flatMap((k) => {
        const change = fn(k.change)
        return change === null ? [] : [{ change, bytes: this.bytes(change) }]
      })
    this.undos = map(this.undos)
    this.redos = map(this.redos)
  }

  get canUndo() {
    return this.undos.length > 0
  }

  get canRedo() {
    return this.redos.length > 0
  }
}

/** A change of a file kept as text (a song, a sound): its text before and after. */
export interface TextChange {
  before: string
  after: string
}

/** What a text change takes: two bytes a character, as JavaScript strings. */
const textBytes = (c: TextChange) => (c.before.length + c.after.length) * 2

/** A History for each file of a page whose files are text (each song, each sound), by name. */
export class TextHistories {
  private readonly byName = new Map<string, History<TextChange>>()

  push(name: string, before: string, after: string) {
    let h = this.byName.get(name)
    if (!h) this.byName.set(name, (h = new History(textBytes)))
    h.push({ before, after })
  }

  undo(name: string): TextChange | null {
    return this.byName.get(name)?.undo() ?? null
  }

  redo(name: string): TextChange | null {
    return this.byName.get(name)?.redo() ?? null
  }

  /** Forgets the undo of a deleted file. */
  forget(name: string) {
    this.byName.delete(name)
  }

  renamed(from: string, to: string) {
    const h = this.byName.get(from)
    this.byName.delete(from)
    if (h) this.byName.set(to, h)
  }
}
