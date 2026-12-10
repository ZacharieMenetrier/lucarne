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

/** What a change kept as text takes (a song, a sound, before and after): two bytes a
 * character, as JavaScript strings. */
export const textBytes = (c: { before: string; after: string }) => (c.before.length + c.after.length) * 2
