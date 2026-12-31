// Randomness the engine owns, so a game plays the same again from the same seed.
//
//   random()                       // a number from 0 to 1 (never 1)
//   Math.floor(random() * 6) + 1   // a die: integers in a range are the game's one-liners
//
// The generator is sfc32: four 32-bit words of state, fast and good enough for games. Each Play
// and each `game.restart()` seeds it anew (see engine.ts): `lucarne.play({ seed })` and
// `?play&seed=42` fix the seed, and an error shows the seed it happened with, to play it again.
// `random.state` reads and sets the state, so a game that wants the same loot after loading a
// save keeps it in the save.

import { currentPhase } from './phase'

let a = 0
let b = 0
let c = 0
let d = 0

/** Stops `random()` where drawing would make it depend on how often the screen refreshes. */
function checkPhase() {
  const p = currentPhase()
  if (p === 'draw' || p === 'ui') throw new Error('random() while drawing would change the game: draw from values set in a script.')
  if (p === 'condition') throw new Error('random() in an until() condition: an until() condition only reads.')
  if (p === 'camera') throw new Error('random() in the look of camera.follow(actor, look): it only reads. Pick it in a script.')
  if (p === 'picture') throw new Error('random() while the editor draws actors: pick it in create().')
  // Every machine renders its own frames, as often as its display: a pick there would differ.
  if (p === 'render') throw new Error('random() in render.ts would differ from one machine to another: pick it in a script, or vary with time and at in a shader.')
}

function next(): number {
  a >>>= 0
  b >>>= 0
  c >>>= 0
  d >>>= 0
  const t = (a + b) | 0
  a = b ^ (b >>> 9)
  b = (c + (c << 3)) | 0
  c = (c << 21) | (c >>> 11)
  d = (d + 1) | 0
  const r = (t + d) | 0
  c = (c + r) | 0
  return (r >>> 0) / 4294967296
}

export interface Random {
  /** A number from 0 to 1 (never 1), from the game's seeded generator. */
  (): number
  /** The generator's state: four whole numbers from 0 to 2^32 − 1. Set it back to repeat what follows. */
  state: [number, number, number, number]
}

export const random: Random = Object.defineProperty(
  function random() {
    checkPhase()
    return next()
  },
  'state',
  {
    get(): [number, number, number, number] {
      return [a >>> 0, b >>> 0, c >>> 0, d >>> 0]
    },
    set(v: unknown) {
      const ok = Array.isArray(v) && v.length === 4 && v.every((n) => Number.isInteger(n) && n >= 0 && n < 2 ** 32)
      if (!ok) throw new Error('random.state is four whole numbers from 0 to 2^32 − 1.')
      ;[a, b, c, d] = v as number[]
    },
  },
) as Random

/** Seeds the generator from a 32-bit seed (see engine.ts): the same seed, the same numbers. */
export function seedRandom(seed: number) {
  // The seed spread over the four words (splitmix32), then a few numbers thrown away, so that
  // seeds close to each other start far apart.
  let s = seed >>> 0
  const mix = () => {
    s = (s + 0x9e3779b9) | 0
    let z = s
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b)
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35)
    return (z ^ (z >>> 16)) >>> 0
  }
  a = mix()
  b = mix()
  c = mix()
  d = mix()
  for (let i = 0; i < 12; i++) next()
}

/** A fresh seed for a Play (the runner's, not the game's: the engine may use the platform's). */
export function freshSeed(): number {
  const v = new Uint32Array(1)
  globalThis.crypto.getRandomValues(v)
  return v[0]
}

/**
 * The seed of the game after a `game.restart()`: drawn from the one before, so that a Play
 * started from a fixed seed plays the same through its restarts too.
 */
export function nextSeed(seed: number): number {
  let z = (seed + 0x6d2b79f5) | 0
  z = Math.imul(z ^ (z >>> 15), z | 1)
  z ^= z + Math.imul(z ^ (z >>> 7), z | 61)
  return (z ^ (z >>> 14)) >>> 0
}

/**
 * @internal Runs `fn` with `random` seeded by `seed`, then gives `random` back as it was. What a
 * player's `control()` picks is the same on the server and on the machine that guesses ahead
 * (see net/replica.ts), and never moves the game's own sequence.
 */
export function seeded<T>(seed: number, fn: () => T): T {
  const sa = a
  const sb = b
  const sc = c
  const sd = d
  seedRandom(seed)
  try {
    return fn()
  } finally {
    a = sa
    b = sb
    c = sc
    d = sd
  }
}
