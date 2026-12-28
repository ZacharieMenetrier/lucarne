// What the engine is doing now, and so what game code may do.
//
// The engine sets one phase around every call into game code: importing game.js, the start
// sequence, an update, an `until` condition, a camera's look (`camera.follow`), drawing the world or the UI, or the editor's
// pictures of actors, or a game's own pipeline (`render`, its render.ts). Each operation that changes the game checks it here, so a misuse fails
// at the line that did it, with a message saying what to do instead, rather than as a game
// that behaves differently depending on how often it is drawn.
//
// Outside every phase (`idle`) the engine itself is working: loading a game, a test, the AI
// handle between steps. Nothing is refused then.

export type Phase = 'idle' | 'top-level' | 'start' | 'update' | 'condition' | 'camera' | 'draw' | 'ui' | 'picture' | 'render'

let phase: Phase = 'idle'

/** The phase now. */
export function currentPhase(): Phase {
  return phase
}

/** Runs `fn` in a phase, and comes back to the one before, whatever happens. */
export function inPhase<T>(p: Phase, fn: () => T): T {
  const before = phase
  phase = p
  try {
    return fn()
  } finally {
    phase = before
  }
}

/** Sets the phase (the runner and the editor around an import, which is asynchronous). */
export function setPhase(p: Phase) {
  phase = p
}

/**
 * Throws unless the game may change now: in the start sequence, an update, or the engine's
 * own time. `what` names the operation ("spawn", "remove", "this.x = …").
 */
export function checkChange(what: string) {
  if (phase === 'idle' || phase === 'start' || phase === 'update') return
  throw new Error(refusal(what))
}

/**
 * Throws in render.ts, which sees the frame and never the world: it runs for every displayed
 * frame, on every machine, so what it read there would differ from one display to another.
 * `what` names the reading ("find()", "use()").
 */
export function checkWorld(what: string) {
  if (phase === 'render') throw new Error(`${what} in render.ts: the pipeline sees the frame, never the world. Read it in draw(), where screen.set or a shader's value can carry it.`)
}

/** Why `what` cannot run in this phase. */
export function refusal(what: string): string {
  switch (phase) {
    case 'draw':
    case 'ui':
      return `${what} during ${phase === 'ui' ? 'ui()' : 'draw'}: draw() and ui() only draw. Change the game in a script.`
    case 'top-level':
      return `${what} at the top of a file: do it in a service's create() or a script.`
    case 'condition':
      return `${what} in an until() condition: an until() condition only reads.`
    case 'camera':
      return `${what} in the look of camera.follow(actor, look): it only says where to look. Change the game in a script.`
    case 'picture':
      return `${what} while the editor draws actors: preview() and gizmos() only draw, and a field initializer only sets the actor's own state. Do it in create().`
    case 'render':
      return `${what} in render.ts: the pipeline only places what the frame holds. Change the game in a script.`
    default:
      return `${what} cannot run now.`
  }
}

// --- Who did it ----------------------------------------------------------------
//
// An error stops the game. It names who threw it (`guard k3f9a2x1`, `guard (spawned)`,
// `service dialogue`) and keeps its own stack, which names the function and the line. The
// innermost owner is the one named: an actor's create() run by a service's script blames the
// actor.

const blamed = Symbol('lucarne.blame')

/** Whose drawing or condition runs now: `log()` names it. A script's owner is known by scripts.ts. */
let author: string | null = null

/** Runs `who`'s code outside its scripts (its draw, its until condition), named if it throws. */
export function authored<T>(who: string, fn: () => T): T {
  const before = author
  author = who
  try {
    return fn()
  } catch (err) {
    throw blame(err, who)
  } finally {
    author = before
  }
}

/** Whose code `authored` runs now, or null. */
export function authorNow(): string | null {
  return author
}

/** Notes who an error comes from, unless something closer noted it first. */
export function blame(err: unknown, who: string): unknown {
  if (err && typeof err === 'object' && !(blamed in err)) {
    try {
      Object.defineProperty(err, blamed, { value: who, enumerable: false })
    } catch {
      // A frozen object thrown by the game: it stays unnamed.
    }
  }
  return err
}

/** Who an error comes from, if the engine noted it. */
export function blameOf(err: unknown): string | null {
  return err && typeof err === 'object' && blamed in err ? String((err as Record<symbol, unknown>)[blamed]) : null
}
