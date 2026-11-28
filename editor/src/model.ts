// What every page's state is (the board, the world, a song, a sound): something its views
// listen to. A change calls `emit`, and each listener (the page, its canvas) shows it.

export class Model {
  private readonly listeners = new Set<() => void>()

  /** Calls `fn` after every change; returns what stops it. */
  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  emit() {
    for (const fn of this.listeners) fn()
  }
}
