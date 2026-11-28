// What every page's state is (the board, the world, a song, a sound): something its views
// listen to. A change calls `emit`, and each listener shows it: the canvas on its next frame
// (viewport.ts), the page's panels through `renderOnChange`.
//
// The pointer moves far more often than anything else changes, and only the canvas shows it
// (the cursor, what is under it): `emitPointer` tells the canvas alone. The panels (lists,
// tools, the inspector) are rebuilt at most once per frame, and never for the pointer.

export class Model {
  /** Counts the changes beyond the pointer: what the panels show changed when it moved. */
  revision = 0
  private readonly listeners = new Set<() => void>()

  /** Calls `fn` after every change; returns what stops it. */
  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Something changed. */
  emit() {
    this.revision++
    for (const fn of this.listeners) fn()
  }

  /** Only the pointer moved (with nothing held): only the canvas shows it. */
  emitPointer() {
    for (const fn of this.listeners) fn()
  }
}

/**
 * Renders a page's panels after its model changed: once per frame at most, however many
 * changes came, and not for the pointer alone.
 */
export function renderOnChange(model: Model, render: () => void) {
  let frame = 0
  let shown = model.revision
  model.subscribe(() => {
    if (frame || model.revision === shown) return
    frame = requestAnimationFrame(() => {
      frame = 0
      shown = model.revision
      render()
    })
  })
}
