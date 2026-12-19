// Playing online: the host runs the only copy of the game, and each guest's machine shows
// what the host sends it, and sends its buttons back. The game has no networking code but its
// own screens to host and join (the engine draws none: every game wants them differently):
//
//   *hostScreen(): Script {                      // a service's script
//     this.code = yield* net.host()               // 'KXQRA': the game shows it, friends type it
//   }
//
//   *joinScreen(code: string): Script {
//     try {
//       yield* net.join(code)                     // on success, this machine shows the host's game
//     } catch (err) {
//       this.message = (err as Error).message      // no such game, another version, full…
//     }
//   }
//
// While hosting, guests join at any time and appear to the game as players (see players.ts):
// their buttons are `player.input`, their screen is their camera and their `ui()`, they hear
// their own sounds and music, at their own volume. A guest's machine runs none of the game's code, but how the
// actor they steer moves (`actor.steer`, see predict.ts): it paints the
// pictures it is sent (see wire.ts) with its own copy of the game's sprites, and plays the
// sounds it is told. So a guest feels the time its buttons take to reach the host and the
// picture to come back; a bad connection only ever hurts its owner.
//
// When the host stops, or sends a guest away (`net.leave(player)`), or the connection is
// lost, the guest's game starts again from scratch, and `net.ended` says why.

import { BUTTONS, DEVICES, LETTER_BUTTONS, bitsOf, readLocal, whenInputChanges, type Button, type Held, type PointerAt } from '../input'
import { hearVolumes, type Volumes } from '../sound/audio'
import { heardBy } from '../sound/hearing'
import { hearMusic, stopMusic } from '../sound/music'
import { checkChange } from '../phase'
import { TICK_RATE } from '../game'
import { pictureOf, type Picture } from '../pictures'
import { Playout } from './playout'
import { Ahead, Ticks, steersText } from './predict'
import { Player, addPlayer, localId, playerNumbered, removePlayer } from '../players'
import { Waiting, scriptsGeneration, type Script } from '../scripts'
import type { Call } from '../screen'
import { findSound } from '../sound/sounds'
import { apply, diff, fromWire, toWire, type Delta, type Wire } from './wire'

// --- What carries the messages -----------------------------------------------------

/** One machine connected to another: a reliable channel, and a fast one that may lose messages. */
export interface Peer {
  /** Sends on the reliable channel: never lost, in order (throws when it cannot). */
  sendControl(text: string): void
  /** Sends on the play channel: never resent (a late picture is worth nothing), in any order. */
  sendPlay(text: string): void
  onControl: (text: string) => void
  onPlay: (text: string) => void
  /**
   * The other side closed the connection without a last word, or it failed: lost. Never called
   * for this side's own `close()`.
   */
  onClose: () => void
  /**
   * Ends the connection. A `lastWord` (a goodbye) is sent first on the reliable channel, and
   * the connection stays until the other side closed it (or a while), so that it arrives: the
   * side that hears it closes at once.
   */
  close(lastWord?: string): void
}

const STEP = 1000 / TICK_RATE

/** The goodbye: the visit ends, and the side that hears it closes the connection. */
const BYE = JSON.stringify({ t: 'bye' })
/** The host sends a picture, or this, at least this often: silence for LOST_MS means lost. */
const BEAT_MS = 500
/** A guest who hears nothing from the host for this long has lost it (a paused host still beats). */
const LOST_MS = 5000
/** A guest the host hears nothing from for this long is gone (a hidden guest's page still beats). */
const GONE_MS = 10000

/** What makes connections: WebRTC through a meeting point (webrtc.ts), or the tests' own. */
export interface Network {
  /**
   * Opens a room for this version of the game: its code. Each guest comes through `onPeer`.
   * `onLost`: the meeting point forgot the room (the host did not ask it for a long while), so
   * the code stopped working.
   */
  host(version: string, onPeer: (peer: Peer) => void, onLost: () => void): Promise<string>
  /** No more guests: the code stops working, and hosting again opens a new room. */
  closeRoom(): void
  /** Connects to the host of the room `code`; rejects with what went wrong, for a person to read. */
  join(code: string, version: string): Promise<Peer>
  /** Closes the room and every connection. */
  shutdown(): void
}

/** What the runner does when this machine joins a game, and when that ends. */
export interface Watcher {
  /** This machine shows the host's game now. */
  watch(view: Guesting): void
}

let network: Network | null = null
/** The version of the game (guests of another version cannot join), worked out once and only
 * when this machine goes online (it reads every file). */
let versionOf: () => Promise<string> = async () => ''
let version: Promise<string> | null = null
let watcher: Watcher | null = null

/** Sets what makes connections, and how to know the version of the game (the editor, at each Play). */
export function setNetwork(n: Network | null, versionOfGame: () => Promise<string>) {
  network = n
  versionOf = versionOfGame
  version = null
}

/** The version of the game playing: guests of another version cannot join. */
function gameVersion(): Promise<string> {
  return (version ??= versionOf())
}

/** Sets what happens when this machine joins a game (the runner). */
export function setWatcher(w: Watcher | null) {
  watcher = w
}

// --- The game's side -----------------------------------------------------------------

/**
 * Waits for something done outside the game (a connection), at the start of an update. What
 * it waits for learns whether a script still wants it (`wanted`): one that was stopped, or a
 * game that was started again, never sees what it asked for.
 */
class Pending<T> extends Waiting {
  settled = false
  value: T | undefined
  error: unknown = null
  /** The script stopped waiting before it was settled (stopped, or its owner removed). */
  private abandoned = false
  /** The scripts' world it was asked in: a restart or a new game forgets every script. */
  private readonly world = scriptsGeneration()
  constructor(
    private readonly name: string,
    start: (self: Pending<T>) => Promise<T>,
  ) {
    super()
    start(this).then(
      (v) => {
        this.settled = true
        this.value = v
      },
      (err) => {
        this.settled = true
        this.error = err instanceof Error ? err : new Error(String(err))
      },
    )
  }
  ready() {
    return this.settled
  }
  label() {
    return this.name
  }
  end() {
    if (!this.settled) this.abandoned = true
  }
  /** A script still waits for it, in the game it was asked in. */
  get wanted() {
    return !this.abandoned && scriptsGeneration() === this.world
  }
}

/** Why the last session of this machine as a guest ended, for the game to say. */
export type Ended = 'closed' | 'lost'
let ended: Ended | null = null

export const net = {
  /**
   * Opens this game to guests: waits until the meeting point gives it a code, and returns it
   * (5 letters, no I or O). From then on, anyone with the code joins, until `net.close()` or
   * the game stops. Hosting again returns the same code (after `net.close()`, a new one).
   */
  *host(): Script<string> {
    if (hosting?.open) return hosting.code
    // Two scripts asking at once get the same room.
    let room = opening
    if (!room) {
      const made = (room = opening = openRoom())
      const done = () => {
        if (opening === made) opening = null
      }
      made.then(done, done)
    }
    const w = new Pending('net.host()', () => room)
    yield w
    if (w.error) throw w.error
    return w.value!
  },

  /**
   * Joins the game hosted under `code`. On success, this machine's game stops and it shows
   * the host's: the script never goes on. Throws when it cannot (no game with that code,
   * another version of the game, full, no connection): the message says why. A script stopped
   * while it joins (a "cancel" in the game's menu) cancels the join.
   */
  *join(code: string): Script<void> {
    if (typeof code !== 'string' || !code.trim()) throw new Error('net.join(code): the code is text, as net.host() gave it.')
    if (hosting?.open || guests.size) throw new Error('net.join(): this game is hosting: it cannot join another.')
    const w = new Pending<void>('net.join()', (self) => joinRoom(code, self))
    yield w
    if (w.error) throw w.error
  },

  /** Takes no more guests: the code stops working. The players online stay. */
  close() {
    checkChange('net.close()')
    if (!hosting?.open) return
    hosting.open = false
    network?.closeRoom()
  },

  /**
   * Sends a player away (a "leave" in their menu, or the host's choice): a guest's machine goes
   * back to its own game. A player who already left is left alone; player 1 is this machine.
   */
  leave(player: Player) {
    checkChange('net.leave()')
    if (!(player instanceof Player)) throw new Error(`net.leave(${String(player)}): a player, as joined() gave it.`)
    if (player.number === 1) throw new Error('net.leave(player 1): player 1 is the machine running the game, and never leaves. To stop playing online, let the game end.')
    if (!player.here) return
    const guest = [...guests].find((g) => g.number === player.number)
    // A guest goes home; a player added by the AI handle (lucarne.join()) just leaves.
    if (guest) guest.part()
    else removePlayer(player.number)
  },

  /**
   * The code guests join with while hosting, else null: after `net.close()`, and when the
   * meeting point forgot the room (the host's page was hidden a long while). Host again for a
   * new code; the players online stay.
   */
  get code(): string | null {
    return hosting?.open ? hosting.code : null
  },

  /**
   * Why this machine's last visit to another's game ended, once its own game started again:
   * `'closed'` (the host stopped, or sent it away), `'lost'` (the connection was lost), or
   * null (it never joined one).
   */
  get ended(): Ended | null {
    return ended
  },
}

// --- Hosting ---------------------------------------------------------------------------

/** A sound as sent: its name, volume, pan, whether it starts, and the tick of the guest's own actor that played it, if one did. */
type Noise = [string, number, number, number, number?]

/** A guest of this game, as the host knows it. */
class Guest {
  /** Their player's number, once they said hello. */
  number = 0
  /** What they hold now, and what they pressed since the last update (a quick tap counts). */
  private held: Held = { buttons: [] }
  private pressed = new Set<Button>()
  /** Their pointers that pressed since the last update, by id: a quick tap counts too. */
  private touched = new Map<number, PointerAt>()
  /** The number of their last message of buttons, and when it came. */
  private lastInput = -1
  /** The number of the message of buttons the last update took: each picture says it, and the guest knows how long its buttons took to be seen. */
  used = -1
  private heardAt = 0
  /** When anything came from them last (a guest silent for GONE_MS is gone). */
  aliveAt = performance.now()
  /** When the last picture (or beat) went to them. */
  sentAt = 0
  /** The last picture they said they have, and the ones sent since, by number. */
  ack = -1
  readonly sent = new Map<number, Wire>()
  /**
   * The last whole picture, sent on the reliable channel: they will have it, so the next ones
   * are differences from it until they confirm one. (A whole picture is large: on the fast
   * channel, losing any of its pieces would lose it all, and every try would be another.)
   */
  whole = -1
  /** Their buttons step by step, for the actor they steer (see predict.ts). */
  readonly ticks = new Ticks()
  /** The sounds heard in the pictures they have not acknowledged: [picture, sounds]. */
  readonly sounds: [number, Noise[]][] = []

  constructor(readonly peer: Peer) {}

  /** Their buttons and pointers for the next update: what they hold, and what they tapped since. */
  take(now: number): Held {
    // Gone quiet (their page hidden, the connection failing): they hold nothing any more. The
    // last message before the silence may be lost, and a held button would stay held for good.
    const quiet = now - this.heardAt > SILENT_MS
    if (quiet) this.held = { buttons: [], device: this.held.device, keys: this.held.keys }
    this.used = this.lastInput
    const buttons = new Set(this.held.buttons)
    for (const b of this.pressed) buttons.add(b)
    this.pressed.clear()
    const pointers = [...(this.held.pointers ?? [])]
    for (const [id, p] of this.touched) {
      const i = pointers.findIndex((q) => q.id === id)
      if (i < 0) pointers.push(p)
      else if (!pointers[i].down) pointers[i] = { ...pointers[i], down: true }
    }
    this.touched.clear()
    return { buttons, pointers, device: this.held.device, keys: this.held.keys, steer: this.ticks.take(quiet) }
  }

  /**
   * A message of buttons, the `n`th: they come in any order, and an older one changes nothing.
   * `bits` are the buttons (BUTTONS' order), `pointers` [id, x, y, down (1 or 0)] each,
   * `device` a place in DEVICES, `keys` what their letter keys print (LETTER_BUTTONS' order).
   * `before` are the buttons of the messages before it, the last first: a tap whose message was
   * lost, or comes after this one, still counts. What a guest sends is checked: they could send
   * anything.
   */
  input(n: number, bits: number, pointers: unknown, device: unknown, keys: unknown, ack: number, now: number, before?: unknown) {
    if (ack > this.ack) this.ack = ack
    if (!(n > this.lastInput)) return
    if (this.lastInput >= 0 && Array.isArray(before)) {
      const missed = Math.min(before.length, n - this.lastInput - 1, REMEMBERED)
      for (let i = 0; i < missed; i++) for (const [j, b] of BUTTONS.entries()) if (before[i] & (1 << j)) this.pressed.add(b)
    }
    this.lastInput = n
    this.heardAt = now
    const buttons = BUTTONS.filter((_, i) => bits & (1 << i))
    for (const b of buttons) this.pressed.add(b)
    const at: PointerAt[] = []
    if (Array.isArray(pointers)) {
      for (const p of pointers.slice(0, MAX_POINTERS)) {
        if (!Array.isArray(p) || !p.slice(0, 3).every(Number.isFinite)) continue
        const [id, x, y, down] = p as number[]
        at.push({ id: Math.trunc(id), x: Math.trunc(clamp(x)), y: Math.trunc(clamp(y)), down: down === 1 })
      }
    }
    for (const p of at) if (p.down) this.touched.set(p.id, p)
    const d = typeof device === 'number' ? DEVICES[device] : undefined
    // A character per key, as a prompt writes it: anything else is not a keyboard's.
    const k = typeof keys === 'string' && [...keys].length === LETTER_BUTTONS.length && !/[\s\p{C}]/u.test(keys) ? keys : undefined
    this.held = { buttons, pointers: at, device: d ?? this.held.device, keys: k ?? this.held.keys }
  }

  /** Ends their visit: they go back to their own game. */
  part() {
    this.peer.close(BYE)
    this.gone()
  }

  gone() {
    if (!guests.delete(this)) return
    if (this.number && playerNumbered(this.number)) removePlayer(this.number)
  }
}

/** A guest who sent no buttons for this long holds none: about 15 messages in a row lost. */
const SILENT_MS = 250

/** How many messages of buttons each one repeats (see `Guest.input`). */
const REMEMBERED = 8

/** A guest's fingers at once: more is no game's, only a broken or hostile guest's. */
const MAX_POINTERS = 10
/** How far off the screen a guest's pointer may be, in game pixels (a drag past its edges). */
const FAR = 10000
const clamp = (v: number) => Math.max(-FAR, Math.min(FAR, v))

let hosting: { code: string; open: boolean } | null = null
/** The room being opened, while the meeting point has not answered. */
let opening: Promise<string> | null = null
/** Counts the times online play stopped (`shutdownNet`): an answer from before is too late. */
let session = 0
const guests = new Set<Guest>()
/** Each picture sent gets the next number: guests acknowledge by it (updates start again at a restart). */
let sequence = 0
/** Bytes sent to guests (or received by this guest) per update, averaged: the play bar shows it. */
let bytesPerUpdate = 0

async function openRoom(): Promise<string> {
  if (!network) throw new Error('Playing online is not available here.')
  const started = session
  const code = await network.host(await gameVersion(), welcome, () => {
    if (hosting?.code === code) hosting.open = false
  })
  if (started !== session) throw new Error('net.host(): the game stopped.')
  hosting = { code, open: true }
  return code
}

/** A guest connected: they become a player when they say hello. */
function welcome(peer: Peer) {
  const g = new Guest(peer)
  guests.add(g)
  beat ??= setInterval(beatGuests, BEAT_MS)
  peer.onControl = (text) => {
    g.aliveAt = performance.now()
    const msg = JSON.parse(text) as { t: string; id?: string }
    if (msg.t === 'hello' && !g.number) {
      try {
        g.number = addPlayer(String(msg.id ?? 'guest').slice(0, 64), () => g.take(performance.now())).number
      } catch (err) {
        guests.delete(g)
        peer.close(JSON.stringify({ t: 'refused', why: (err as Error).message }))
        return
      }
      peer.sendControl(JSON.stringify({ t: 'welcome', number: g.number }))
    } else if (msg.t === 'bye') {
      // They left: their side waits for this one to close.
      g.gone()
      peer.close()
    }
  }
  peer.onPlay = (text) => {
    g.aliveAt = performance.now()
    const msg = JSON.parse(text) as { t: string; n: number; b: number; p?: unknown; d?: unknown; k?: unknown; ack: number; h?: unknown; s?: unknown }
    if (msg.t !== 'in') return
    g.ticks.hear(msg.s)
    g.input(msg.n, msg.b, msg.p, msg.d, msg.k, msg.ack, g.aliveAt, msg.h)
  }
  peer.onClose = () => g.gone()
}

/** Ticks while guests are online, even when the game is paused. */
let beat: ReturnType<typeof setInterval> | null = null

/**
 * The host keeps in touch: a guest who got nothing for a while gets a beat (the game is
 * paused, not lost), and a guest silent for GONE_MS (or who never said hello) is let go.
 */
function beatGuests() {
  const now = performance.now()
  for (const g of [...guests]) {
    if (now - g.aliveAt > GONE_MS) g.part()
    else if (g.number && now - g.sentAt >= BEAT_MS) {
      g.sentAt = now
      try {
        g.peer.sendPlay('{"t":"beat"}')
      } catch {}
    }
  }
  if (!guests.size && beat) {
    clearInterval(beat)
    beat = null
  }
}

/** After each update: every guest gets their picture, what they heard, their music and their volume. */
export function sendPictures() {
  if (!guests.size) return
  const seq = ++sequence
  let bytes = 0
  for (const g of guests) {
    const p = g.number ? playerNumbered(g.number) : null
    if (!p) continue
    const pic = pictureOf(p)
    if (!pic) continue
    try {
      const w = toWire(pic)
      w.steers = steersText(p, g.ticks.said?.[0])
      // From the last picture they confirmed, else from the last whole one (on its way, sure
      // to arrive), else a whole picture, on the reliable channel.
      const from = g.sent.has(g.ack) ? g.ack : g.sent.has(g.whole) ? g.whole : -1
      const base = from === -1 ? null : g.sent.get(from)!
      const heard = heardBy(p).map((h): Noise => {
        const n: Noise = [h.sound.name, Math.round(h.volume * 100) / 100, Math.round(h.pan * 100) / 100, h.start ? 1 : 0]
        if (h.own && g.ticks.said) n.push(g.ticks.said[0])
        return n
      })
      g.sounds.push([seq, heard])
      while (g.sounds.length && (g.sounds[0][0] <= g.ack || g.sounds.length > 120)) g.sounds.shift()
      const v = p.volume
      const volume = v.all === 1 && v.music === 1 && v.sounds === 1 ? undefined : [v.all, v.music, v.sounds].map((x) => Math.round(x * 100) / 100)
      const packet = JSON.stringify({ t: 'pic', u: seq, b: from, i: g.used, k: g.ticks.said, d: diff(base, w), s: g.sounds.filter(([, list]) => list.length), m: p.music?.name ?? null, v: volume })
      if (base) g.peer.sendPlay(packet)
      else {
        g.peer.sendControl(packet)
        g.whole = seq
      }
      g.sentAt = performance.now()
      bytes += packet.length
      g.sent.set(seq, w)
      for (const k of g.sent.keys()) if ((k < g.ack || k < seq - 120) && k !== g.whole) g.sent.delete(k)
      // A whole picture they have long confirmed past, or that is too old to build on, is let go.
      if (g.whole !== -1 && (g.whole < g.ack || g.whole < seq - 120)) {
        g.sent.delete(g.whole)
        g.whole = -1
      }
    } catch (err) {
      // One guest's connection never stops the game (a picture it cannot take): that guest
      // goes back to its own game, the others play on.
      console.error(`A guest (player ${g.number}) could not be sent their picture: they leave.`, err)
      g.part()
    }
  }
  bytesPerUpdate = bytesPerUpdate * 0.95 + bytes * 0.05
}

/** Ends hosting and every visit: the game stopped. */
export function shutdownNet() {
  for (const g of [...guests]) g.peer.close(BYE)
  guests.clear()
  if (beat) clearInterval(beat)
  beat = null
  hosting = null
  opening = null
  session++
  watching?.leave()
  network?.shutdown()
}

/** How the connection is doing, for the play bar. */
export function netStats(): { role: 'host' | 'guest' | null; code: string | null; guests: number; bytes: number; behind: number; delay: number } {
  return { role: hosting ? 'host' : watching ? 'guest' : null, code: net.code, guests: guests.size, bytes: Math.round(bytesPerUpdate), behind: watching?.behind ?? 0, delay: watching?.delay ?? 0 }
}

// --- Joining -----------------------------------------------------------------------------

let watching: Guesting | null = null

async function joinRoom(code: string, asked: Pending<void>): Promise<void> {
  if (!network) throw new Error('Playing online is not available here.')
  const runner = watcher
  if (!runner) throw new Error('net.join(): no game is running here.')
  // The script that asked was stopped (a "cancel"), the game started again or stopped while
  // connecting: the connection is let go, and this machine keeps its own game.
  const unwanted = () => !asked.wanted || watcher !== runner || hosting?.open || guests.size > 0
  const peer = await network.join(code.trim().toUpperCase(), await gameVersion())
  if (unwanted()) {
    peer.close(BYE)
    throw new Error('net.join(): the join was cancelled.')
  }
  const number = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      peer.close(BYE)
      reject(new Error('The host did not answer.'))
    }, 10000)
    peer.onControl = (text) => {
      const msg = JSON.parse(text) as { t: string; number?: number; why?: string }
      clearTimeout(timer)
      if (msg.t === 'welcome') resolve(msg.number!)
      else {
        // Refused (full), or a goodbye: the host waits for this side to close.
        peer.close()
        reject(new Error(msg.why ?? 'The host refused.'))
      }
    }
    peer.onClose = () => {
      clearTimeout(timer)
      reject(new Error('The connection was lost.'))
    }
    peer.sendControl(JSON.stringify({ t: 'hello', id: localId() }))
  })
  if (unwanted()) {
    // The host made them a player already: a goodbye takes them out.
    peer.close(BYE)
    throw new Error('net.join(): the join was cancelled.')
  }
  ended = null
  const view = new Guesting(peer, number)
  watching = view
  runner.watch(view)
}

/** This machine as a guest: what it shows and hears of the host's game, and the buttons it sends. */
export class Guesting {
  /** The last picture that came (the AI handle's `picture()`). */
  picture: Picture | null = null
  /** Called once when the visit ends. */
  onEnd: (why: Ended) => void = () => {}
  private latest = -1
  private readonly have = new Map<number, Wire>()
  private readonly known = new Map<string, Call[]>()
  /** The pictures on this machine's own steady clock (see playout.ts). */
  private readonly playout = new Playout()
  /** The actor it steers, ahead of the host (see predict.ts). */
  private readonly ahead: Ahead
  /** The buttons of the last messages, the last first; and those pressed since the last tick. */
  private before: number[] = []
  private pressed = 0
  private soundsDone = -1
  /**
   * What is heard with each update, until its picture is shown: the sounds, the song and the
   * volume. A sound plays with what made it, not when its picture came, a little earlier.
   */
  private readonly sounds = new Map<number, Noise[]>()
  private readonly songs = new Map<number, [string | null, Volumes]>()
  private lastSent = 0
  /** When each recent message of buttons left, by number; and the message each picture was made with, by update. */
  private readonly sentAt = new Map<number, number>()
  private readonly madeWith = new Map<number, number>()
  /** The picture shown last, and how long buttons take to be seen (averaged, in milliseconds). */
  private shownUpdate = -1
  private seen = 0
  /** When anything came from the host last: silence for LOST_MS ends the visit. */
  private heardAt = performance.now()
  private readonly beat: ReturnType<typeof setInterval>
  /** Each message of buttons is numbered: the host keeps the latest (they come in any order). */
  private inputs = 0
  private over = false

  constructor(
    private readonly peer: Peer,
    /** Its player number in the host's game. */
    readonly number: number,
  ) {
    this.ahead = new Ahead(number)
    peer.onPlay = (text) => this.hear(text)
    peer.onControl = (text) => this.hear(text)
    peer.onClose = () => this.end('lost')
    // A press leaves at once: waiting for the next frame would add half a frame, on average.
    whenInputChanges(() => this.sendInput(performance.now(), true))
    // Also while this page is hidden (no frames then, but timers, slowed): the host hears this
    // machine is still there, and this machine notices a host gone quiet.
    this.beat = setInterval(() => {
      const now = performance.now()
      if (now - this.heardAt > LOST_MS) {
        this.peer.close()
        this.end('lost')
      } else if (now - this.lastSent >= BEAT_MS) this.sendInput(now)
    }, BEAT_MS)
  }

  /** A message from the host: a picture, a beat, or the goodbye. */
  hear(text: string) {
    this.heardAt = performance.now()
    const msg = JSON.parse(text) as { t: string }
    if (msg.t === 'pic') this.receive(msg as Packet, text.length)
    else if (msg.t === 'bye') {
      // The host waits for this side to close.
      this.peer.close()
      this.end('closed')
    }
  }

  private receive(msg: Packet, size: number) {
    // Late: not shown. A whole picture is kept all the same: the next ones are made from it.
    if (msg.u <= this.latest && msg.b !== -1) return
    const base = msg.b === -1 ? null : this.have.get(msg.b)
    if (base === undefined) return
    const w = apply(base, msg.d)
    this.have.set(msg.u, w)
    if (msg.u <= this.latest) return
    for (const k of this.have.keys()) if (k < msg.u - 120) this.have.delete(k)
    this.latest = msg.u
    if (this.known.size > 4000) this.known.clear()
    this.picture = fromWire(w, msg.u, this.known)
    this.playout.add(msg.u, this.picture, performance.now())
    this.ahead.hear(w.steers ?? '', msg.k, performance.now(), w.ms)
    if (msg.i !== undefined) this.madeWith.set(msg.u, msg.i)
    bytesPerUpdate = bytesPerUpdate * 0.95 + size * 0.05
    for (const [seq, list] of msg.s) {
      if (seq <= this.soundsDone) continue
      this.sounds.set(seq, list)
      this.soundsDone = seq
    }
    const [all, music, sounds] = msg.v ?? [1, 1, 1]
    this.songs.set(msg.u, [msg.m, { all, music, sounds }])
    // Not shown for long (this page hidden): what was not heard by then never will be.
    for (const k of this.sounds.keys()) if (k < msg.u - 120) this.sounds.delete(k)
    for (const k of this.songs.keys()) if (k < msg.u - 120) this.songs.delete(k)
    for (const k of this.madeWith.keys()) if (k < msg.u - 120) this.madeWith.delete(k)
  }

  /**
   * The picture to paint at `now`, and how far between its updates; what goes with it is
   * heard. `period`: the display's, when updates fall on it evenly (see playout.ts).
   */
  shownAt(now: number, period?: number) {
    const shown = this.playout.at(now, period)
    if (!shown) return null
    const u = shown.picture.update
    if (u !== this.shownUpdate) {
      // A new picture: the buttons it was made with left this long ago, until it is shown
      // whole (painted between two updates, it is whole one update later).
      this.shownUpdate = u
      const left = this.sentAt.get(this.madeWith.get(u) ?? -1)
      const seen = performance.now() + (1 - shown.alpha) * STEP - (left ?? 0)
      if (left !== undefined) this.seen = this.seen ? this.seen * 0.95 + seen * 0.05 : seen
    }
    // In update order (the order they came). Half a second late is too late: they are dropped.
    for (const [seq, list] of this.sounds) {
      if (seq > u) break
      this.sounds.delete(seq)
      if (seq <= u - 30) continue
      for (const [name, volume, pan, start, tick] of list) {
        // Its own, heard when it was pressed.
        if (tick !== undefined && this.ahead.heard(name, tick)) continue
        const s = findSound(name)
        if (!s) continue
        if (start) s.sound(volume, pan)
        else s.move(volume, pan)
      }
    }
    let heard: [string | null, Volumes] | undefined
    for (const [seq, mix] of this.songs) {
      if (seq > u) break
      heard = mix
      this.songs.delete(seq)
    }
    if (heard) {
      hearVolumes(heard[1])
      hearMusic(heard[0])
    }
    return this.ahead.show(shown, this.picture)
  }

  /** How far behind the quickest pictures this machine paints, in milliseconds. */
  get behind() {
    return this.playout.behind
  }

  /** How long this machine's buttons take to be seen, in milliseconds: to the host, its next update, back, and waiting to be shown. */
  get delay() {
    return Math.round(this.seen)
  }

  /**
   * Sends this machine's buttons, pointers, the device it uses and what its keys print, and the last picture it has
   * (at most once per update's time, unless a key or a pointer was just pressed or let go).
   * At a frame (not `changed`), the actor it steers goes on; `period` as for `shownAt`.
   */
  sendInput(now: number, changed = false, period?: number) {
    if (this.over) return
    const ticks = changed ? 0 : this.ahead.due(now, period)
    if (!changed && !ticks && now - this.lastSent < 1000 / 60 - 1) return
    this.lastSent = now
    const held = readLocal()
    const bits = bitsOf(held.buttons)
    this.pressed |= bits
    if (ticks) {
      this.ahead.run(ticks, this.pressed)
      this.pressed = 0
    }
    // The time it really leaves (`now` may be when the frame began): `delay` counts from it.
    this.sentAt.set(++this.inputs, performance.now())
    this.sentAt.delete(this.inputs - 240)
    const msg: Record<string, unknown> = { n: this.inputs, b: bits, d: DEVICES.indexOf(held.device!), k: held.keys, ack: this.latest, h: this.before, s: this.ahead.message }
    this.before = [bits, ...this.before.slice(0, REMEMBERED - 1)]
    if (held.pointers?.length) msg.p = held.pointers.map((p) => [p.id, p.x, p.y, p.down ? 1 : 0])
    try {
      this.peer.sendPlay(JSON.stringify({ t: 'in', ...msg }))
    } catch {
      // The connection is closing: the visit ends with it.
    }
  }

  /** This machine leaves (■, or the window closes). */
  leave() {
    if (this.over) return
    this.peer.close(BYE)
    this.end('closed')
  }

  private end(why: Ended) {
    if (this.over) return
    this.over = true
    clearInterval(this.beat)
    whenInputChanges(null)
    if (watching === this) watching = null
    stopMusic()
    ended = why
    this.onEnd(why)
  }
}

/**
 * A picture as sent: its number, the one it is made from (-1: none), what changed, the sounds,
 * the music and the volume (all, music, sounds; left out when all three are 1).
 */
interface Packet {
  t: 'pic'
  u: number
  b: number
  /** The tick of the actor the guest steers the update took (see `Ticks.said`). */
  k?: [number, number, number]
  /** The guest's message of buttons the update took (left out by an older host). */
  i?: number
  d: Delta
  s: [number, [string, number, number, number][]][]
  m: string | null
  v?: [number, number, number]
}

/** Forgets the last visit's end (a new Play). */
export function resetNet() {
  ended = null
}
