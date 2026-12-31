// What each player feels: the rumble their gamepad gives in an update (`input.rumble()`).
// Settled once per update, as the sounds are (see sound/hearing.ts): this machine's gamepad
// gives player 1's, a guest online the ones the host sends it. While a script drives the game,
// nothing rumbles: it is listed.
//
// Both motors of the pad turn at the same strength: how they feel differs from pad to pad (a
// Steam Deck has none, and plays it on its trackpads), so a game says how hard and how long.

import { isPad, padInHand, type Rumble } from './input'
import { localPlayer, players, type Player } from './players'
import { TICK_RATE } from './time'
import { isQuiet } from './sound/sounds'

/** What each player felt start in the last update. */
let lastFelt = new Map<Player, Rumble>()
/** While a script drives the game: what each player felt, by number. */
const logs = new Map<number, Rumble[]>()

/** Settles what the update asked for, for every player (called after each update). */
export function settleRumbles() {
  const out = new Map<Player, Rumble>()
  for (const p of players) {
    const r = p.input.takeRumble()
    // Only a gamepad in hand rumbles, not one left on the table while the keyboard is used.
    if (!r || !isPad(p.input.device)) continue
    out.set(p, r)
    if (isQuiet()) logs.set(p.number, [...(logs.get(p.number) ?? []), r])
  }
  lastFelt = out
}

/** What a player felt start in the last update. */
export function feltBy(p: Player): Rumble | null {
  return lastFelt.get(p) ?? null
}

/** This machine's gamepad gives what player 1 felt start in the last update. */
export function feelLocal() {
  const p = localPlayer()
  const r = p && feltBy(p)
  if (r && !isQuiet()) feel(r)
}

/** The gamepad in hand on this machine rumbles, instead of what it was giving. */
export function feel({ strength, updates }: Rumble) {
  void actuator()?.playEffect('dual-rumble', {
    duration: (updates * 1000) / TICK_RATE,
    strongMagnitude: strength,
    weakMagnitude: strength,
  // Refused (a pad just unplugged, one that cannot): a game goes on without.
  }).catch(() => {})
}

/** This machine's gamepad goes still (the game is paused, stopped or started again). */
export function stopRumble() {
  void actuator()?.reset().catch(() => {})
}

/** The motors of the gamepad in hand; none in some browsers (Firefox), and on some pads. */
function actuator(): GamepadHapticActuator | null {
  return padInHand()?.vibrationActuator ?? null
}

/** What a player felt while a script drove the game, since the last call. */
export function feltLog(number: number): Rumble[] {
  const out = logs.get(number) ?? []
  logs.delete(number)
  return out
}

/** Forgets what was felt (a new game). */
export function resetRumbles() {
  lastFelt = new Map()
  logs.clear()
}
