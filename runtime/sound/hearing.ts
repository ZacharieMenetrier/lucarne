// What each player hears: the sounds played in an update, placed from that player's camera,
// and their music, at their volume. Mixed once per update, after the world's pictures (see engine.ts); this
// machine plays player 1's, a guest online the ones the host sends it.
//
// A player listens from the middle of their screen:
//
// - A sound anywhere on their screen is at full volume. Beyond the edge it fades, to silence
//   half a screen further. Up and down count as distance only.
// - Left or right: by where it is on the screen, never all in one ear (MAX_PAN).
// - A sound in another map than their camera's is not heard: a room is a room.
// - A sound played at an actor follows it while it rings: a bee flying by.
// - A sound played again while it rings for that player starts over, as on one machine.
// - Loops (`sound(…).loop()`, `player.loop()`) are heard by the same rules. The same sound at
//   several actors is one loop, as loud as its loudest and placed among them, each counting for
//   how loud it is: ten torches are no louder than one, and nothing jumps from ear to ear.

import { hearVolumes } from './audio'
import { mapAt } from '../maps'
import { localPlayer, players, type Player } from '../players'
import { screen } from '../screen'
import { currentLoops, hearLoops, isQuiet, takePlayed, type HeardLoop, type Sound, type Where } from './sounds'
import { hearMusic } from './music'
import { TICK_RATE, currentUpdate } from '../time'
import { Actor } from '../world'

/** How far to one side a sound can go (1 would be one ear alone). */
const MAX_PAN = 0.6
/** A change of volume or place smaller than this is not sent. */
const STEP = 0.02

/** What a player hears happen in an update: a sound starting, or one ringing that moved. */
export interface Heard {
  sound: Sound
  volume: number
  pan: number
  start: boolean
  /** The player whose machine played it, and heard it there already, if one did (see `Played.by`). */
  by?: Player | null
}

interface Ringing {
  at: Where
  /** The last update it rings in. */
  until: number
  volume: number
  pan: number
}

/** The sounds still ringing for each player. */
let ringing = new Map<Player, Map<Sound, Ringing>>()
/** What each player heard in the last update. */
let lastHeard = new Map<Player, Heard[]>()
/** The loops each player hears since the last update. */
let loops = new Map<Player, HeardLoop[]>()
/** While a script drives the game: the names each player heard, by number. */
const logs = new Map<number, string[]>()

/** How loud, and where left or right, a player hears a sound played at `at`. */
export function placeFor(p: Player, at: Where): { volume: number; pan: number } {
  if (!at) return { volume: 1, pan: 0 }
  const c = p.camera
  const hw = screen.width / 2
  const hh = screen.height / 2
  if (hw <= 0 || hh <= 0) return { volume: 1, pan: 0 }
  const cx = c.x + hw
  const cy = c.y + hh
  const beyondX = Math.max(0, Math.abs(at.x - cx) - hw) / hw
  const beyondY = Math.max(0, Math.abs(at.y - cy) - hh) / hh
  const volume = Math.max(0, 1 - Math.max(beyondX, beyondY))
  // Its map is looked for last: a large game has many loops, nearly all of them far away.
  if (volume > 0 && c.map !== null) {
    const m = mapAt(at.x, at.y)
    if (m && m.name !== c.map) return { volume: 0, pan: 0 }
  }
  const pan = Math.max(-1, Math.min(1, (at.x - cx) / hw)) * MAX_PAN
  return { volume, pan }
}

const hundredth = (v: number) => Math.round(v * 100) / 100

/** The loops a player hears now: theirs, everyone's, and those around their screen. */
function loopsFor(p: Player): HeardLoop[] {
  const mixed = new Map<string, { volume: number; sum: number; pan: number }>()
  const add = (s: Sound, volume: number, pan: number) => {
    if (volume <= 0) return
    const m = mixed.get(s.name)
    if (!m) mixed.set(s.name, { volume, sum: volume, pan: pan * volume })
    else {
      m.volume = Math.max(m.volume, volume)
      m.sum += volume
      m.pan += pan * volume
    }
  }
  for (const l of currentLoops()) {
    if (l.to && l.to !== p) continue
    const { volume, pan } = placeFor(p, l.at)
    add(l.sound, volume, pan)
  }
  return [...mixed].map(([name, m]) => [name, hundredth(m.volume), hundredth(m.pan / m.sum)])
}

/** Mixes the sounds played since the last mix, for every player (called after each update). */
export function mixSounds() {
  const now = currentUpdate()
  const events = takePlayed()
  // A loop ends with its actor, or its player.
  for (const l of currentLoops()) if ((l.at instanceof Actor && l.at.removed) || l.to?.here === false) l.end()
  const next = new Map<Player, Map<Sound, Ringing>>()
  const out = new Map<Player, Heard[]>()
  const nextLoops = new Map<Player, HeardLoop[]>()
  for (const p of players) {
    const ring = ringing.get(p) ?? new Map<Sound, Ringing>()
    next.set(p, ring)
    const heard: Heard[] = []
    for (const [s, r] of ring) {
      if (r.until < now) {
        ring.delete(s)
        continue
      }
      if (!r.at) continue
      const { volume, pan } = placeFor(p, r.at)
      if (Math.abs(volume - r.volume) < STEP && Math.abs(pan - r.pan) < STEP) continue
      r.volume = volume
      r.pan = pan
      heard.push({ sound: s, volume, pan, start: false })
    }
    for (const e of events) {
      if (e.to && e.to !== p) continue
      const { volume, pan } = placeFor(p, e.at)
      if (volume <= 0) continue
      ring.set(e.sound, { at: e.at, until: now + Math.ceil(e.sound.seconds * TICK_RATE), volume, pan })
      // Played twice in one update: heard once, the last one.
      for (let i = heard.length - 1; i >= 0; i--) if (heard[i].sound === e.sound) heard.splice(i, 1)
      heard.push({ sound: e.sound, volume, pan, start: true, by: e.by })
    }
    out.set(p, heard)
    const looped = loopsFor(p)
    nextLoops.set(p, looped)
    if (isQuiet()) {
      const log = logs.get(p.number) ?? []
      for (const h of heard) if (h.start) log.push(h.sound.name)
      // A loop is listed once, when it begins to be heard.
      const before = loops.get(p) ?? []
      for (const [name] of looped) if (!before.some((l) => l[0] === name)) log.push(name)
      logs.set(p.number, log)
    }
  }
  ringing = next
  lastHeard = out
  loops = nextLoops
}

/** What a player heard in the last update. */
export function heardBy(p: Player): readonly Heard[] {
  return lastHeard.get(p) ?? []
}

/** The loops a player hears since the last update. */
export function loopsBy(p: Player): readonly HeardLoop[] {
  return loops.get(p) ?? []
}

/** This machine plays what player 1 heard in the last update, and their music, at their volume. */
export function hearLocal() {
  const p = localPlayer()
  if (!p || isQuiet()) return
  hearVolumes(p.volume)
  for (const h of heardBy(p)) {
    if (h.start) h.sound.sound(h.volume, h.pan)
    else h.sound.move(h.volume, h.pan)
  }
  hearLoops(loopsBy(p))
  hearMusic(p.music?.name ?? null)
}

/** The names of the sounds a player heard while a script drove the game, since the last call. */
export function heardLog(number: number): string[] {
  const out = logs.get(number) ?? []
  logs.delete(number)
  return out
}

/** Forgets every sound ringing (a new game). */
export function resetHearing() {
  ringing = new Map()
  lastHeard = new Map()
  loops = new Map()
  logs.clear()
}

/** The names of the sounds player 1 heard while a script drove the game, since the last call. */
export function heardSounds(): string[] {
  return heardLog(1)
}
