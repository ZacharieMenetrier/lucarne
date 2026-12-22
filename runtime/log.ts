// `log()`: what a game's code writes down while it is made, shown in Play's Log.
//
// It may be called anywhere, drawing and render.ts included: it reads the game and never changes
// it. Play keeps what is logged (`keepLog`, see editor/src/play/log.ts). Nothing does in an
// exported game: there a forgotten log() costs a call and shows nowhere.

import { authorNow, currentPhase } from './phase'
import { askingOwner, ownerState } from './scripts'
import { currentUpdate } from './time'

/** What keeps the log: given the values, who logged them, and in which update (0: the start). */
export type LogKeeper = (values: readonly unknown[], by: string, tick: number) => void

let keeper: LogKeeper | null = null

/** Play keeps the log from now on (null: nothing does). */
export function keepLog(fn: LogKeeper | null) {
  keeper = fn
}

/**
 * Writes values in Play's Log, with the update, who logged them and the line of code:
 * `log('hit', this.health)`. Numbers, texts, lists, sprites; an actor (`log(this)`) shows its
 * values. They are kept as they are now, whatever they become later. A line that logs at every
 * update stays one row, with its last values and a count. Works everywhere, `draw()` included.
 * An exported game logs nothing.
 */
export function log(...values: unknown[]): void {
  keeper?.(values, who(), currentUpdate())
}

function who(): string {
  const owner = authorNow() ?? (askingOwner() ?? ownerState())?.label()
  if (owner) return owner
  switch (currentPhase()) {
    case 'camera':
      return 'camera.follow()'
    case 'render':
      return 'render.ts'
    case 'top-level':
      return 'top of a file'
    default:
      return 'game'
  }
}
