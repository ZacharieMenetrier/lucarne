// Playing online: one machine is the server, and decides everything. It runs the only real
// copy of the game: every script, every rule. Each player's machine is sent the part of the
// world they see, as state (snapshot.ts), builds a copy of it and draws it itself
// (replica.ts), and sends its buttons, one message for each of its own updates.
//
// A player never waits for the server to see what they do: their machine runs the
// `control()` of their own actors at once, with the buttons it just sent (the guess), and the
// server runs the same `control()` with the same buttons when they arrive. When the two
// disagree, the server's state wins and the buttons since are played again from it.
//
// The server is the machine that hosts: the player who called `net.host()`, or a server with
// nobody at it (`lucarne host`, server/host.mjs), where every player joins. The game has no
// networking code but its own screens to host and join (the engine draws none):
//
//   *hostScreen(): Script {                      // a service's script
//     this.code = yield* net.host()               // 'KXQRA': the game shows it, friends type it
//   }
//
//   *joinScreen(code: string): Script {
//     try {
//       yield* net.join(code)                     // on success, this machine shows the server's game
//     } catch (err) {
//       this.message = (err as Error).message      // no such game, another version, full…
//     }
//   }
//
// Each message of buttons is numbered and run once, in order, one per update: the server and
// the guess then agree on what each press did. Messages arrive unevenly, so the server keeps
// one in hand when it can; when none is there, that player's actors wait an update, and catch
// it up later (never more updates than the time that passed: a machine sending faster gains
// nothing).
//
// Hits are judged as the player saw them (see "Seen then" below): while a player's
// `control()` runs on the server, the other players' actors are where that player's screen
// showed them when they pressed.
//
// When the server stops, or sends a player away (`net.leave(player)`), or the connection is
// lost, that machine's own game starts again from scratch, and `net.ended` says why.

import { BUTTONS, DEVICES, LETTER_BUTTONS, NO_HELD, heldLocal, type Button, type Held, type PointerAt, type Rumble } from '../input'
import { hearVolumes, type Volumes } from '../sound/audio'
import { feel, feltBy, stopRumble } from '../rumble'
import { heardBy, loopsBy } from '../sound/hearing'
import { hearMusic, stopMusic } from '../sound/music'
import { checkChange } from '../phase'
import { Playout } from './playout'
import { readLanguages } from '../language'
import { Player, addPlayer, isHeadless, localId, localLanguages, playerNumbered, removePlayer } from '../players'
import { Waiting, scriptsGeneration, type Script } from '../scripts'
import { TICK_RATE, currentUpdate } from '../time'
import { findSound, hearLoops, type HeardLoop } from '../sound/sounds'
import { Replica, ownedIn, type Frame, type Snap } from './replica'
import { resetSnapshots, snapshotFor } from './snapshot'
import { apply, diff, type Delta, type Parts } from './wire'
import { rewind, restore, remember, resetSeen } from './seen'
import { lined } from './line'

// --- What carries the messages -----------------------------------------------------

/** One machine connected to another: a reliable channel, and a fast one that may lose messages. */
export interface Peer {
  /** Sends on the reliable channel: never lost, in order (throws when it cannot). */
  sendControl(text: string): void
  /** Sends on the play channel: never resent (a late snapshot is worth nothing), in any order. */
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
  /** From now on a message longer than `most` characters, once inflated, is not read (a server's guests: see `welcome`). */
  limit?(most: number): void
}

const STEP = 1000 / TICK_RATE

/** The goodbye: the visit ends, and the side that hears it closes the connection. */
const BYE = JSON.stringify({ t: 'bye' })
/** The server sends a snapshot, or this, at least this often: silence for LOST_MS means lost. */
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
   * the code stopped working. `server`: a server with nobody at it, which has one code for
   * good (its `key` opens it) and is listed with how many play there.
   */
  host(version: string, onPeer: (peer: Peer) => void, onLost: () => void, server?: { key: string; players: () => number }): Promise<string>
  /** The servers open for this version of the game, the fullest first. */
  servers(version: string): Promise<Server[]>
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

/** A server players can join: a game run by `lucarne host`, for this version of the game. */
export interface Server {
  /** What `net.join()` takes. */
  readonly code: string
  /** How many play there, as of a few seconds ago. */
  readonly players: number
}

/** Why the last session of this machine as a guest ended, for the game to say. */
export type Ended = 'closed' | 'lost'
let ended: Ended | null = null

export const net = {
  /**
   * Opens this game to guests: waits until the meeting point gives it a code, and returns it
   * (5 letters, no I or O; a server run by `lucarne host` has 12, and keeps them for good). From then on, anyone with the code joins, until `net.close()` or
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

  /**
   * The servers of this game that are up (each a game run by `lucarne host`, from the same
   * files as this one), the fullest first: an empty list when there is none. Join one with
   * `net.join(server.code)`; a game lists them in its own menu, or joins the first by itself.
   * A game a player hosts is never listed: only its code leads to it. Throws when the meeting
   * point cannot be reached: the message says why.
   */
  *servers(): Script<Server[]> {
    const w = new Pending<Server[]>('net.servers()', async () => {
      if (!network) throw new Error('Playing online is not available here.')
      return network.servers(await gameVersion())
    })
    yield w
    if (w.error) throw w.error
    return w.value!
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
    if (player.number === 1 && !isHeadless()) throw new Error('net.leave(player 1): player 1 is the machine running the game, and never leaves. To stop playing online, let the game end.')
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

/**
 * A guest none of whose buttons came for this many updates (a quarter of a second) holds
 * none, and their actors go on with nothing held. Counted in the server's updates, not on a
 * clock: a moment the server itself stood still is nobody's silence.
 */
const SILENT = 15
/** A guest's fingers at once: more is no game's, only a broken or hostile guest's. */
const MAX_POINTERS = 10
/** How far off the screen a guest's pointer may be, in game pixels (a drag past its edges). */
const FAR = 10000
const clamp = (v: number) => Math.max(-FAR, Math.min(FAR, v))
/** The messages of buttons each message carries again, the newest first: one lost is in the next. */
const RESENT = 5
/**
 * The messages of buttons kept in hand when they are there, against uneven arrivals: one on a
 * steady connection, up to MOST_IN_HAND on one whose messages come in bursts (each update
 * that found none counts, and is forgotten in a few seconds: `Guest.rough`). A message in
 * hand is an update of delay for what the others see of that player, never for the player.
 */
const IN_HAND = 1
const MOST_IN_HAND = 4
/** Messages a guest may send between two updates: more are not read (see `Guest.heard`). */
const MOST_HEARD = 60
/** A message of buttons is short: a longer one is not read. */
const LONGEST_MESSAGE = 8192
/** The updates a guest's actors may catch up at most (after waiting for buttons), and how many more per update. */
const MOST_OWED = SILENT + 1
const CATCH_UP = 2
/**
 * Messages of buttons waiting beyond the ones in hand and the ones still to catch up, at
 * most: past it the oldest are let go at once. They came in a rush after a silence, when
 * their time had passed already; played one per update they would keep that player's
 * buttons late for seconds.
 */
const MOST_BEHIND = 3
/** How long a connection may take to say hello. */
const HELLO_MS = 5000
/** The connections that have not said hello yet, at most: more are refused. */
const MOST_STRANGERS = 8
/**
 * How far back a guest's screen may have shown the others, in updates before the last
 * snapshot they confirmed: the most their clock waits for uneven snapshots (playout.ts).
 */
const MOST_SHOWN_BEHIND = 10
/** Snapshots and what goes with them are kept this many updates for a guest who acknowledges none. */
const KEPT = 120
/** A guest whose clock runs ahead skips an update after this many snapshots said so, sooner when far ahead. */
const EASE_AFTER = 30
const EASE_SOON = 10

/** A guest of this game, as the server knows it. */
class Guest {
  /** Their player's number, once they said hello. */
  number = 0
  /** Their messages of buttons not run yet, by number, and the update their screen showed the others at when each left. */
  private readonly frames = new Map<number, Held>()
  private readonly shownAt = new Map<number, number>()
  /**
   * The messages of buttons run, counted: what seeds `random` in their `control()`s and names
   * what those spawn. Each snapshot says it, so their machine counts on from it; a number of
   * the guest's own choosing would let it choose its luck.
   */
  count = 0
  /** Updates since a message of buttons that was new came, and whether that is too long (`SILENT`). */
  private quiet = 0
  silent = false
  /** The last message of buttons run: each snapshot says it, and the guest plays the ones since again. */
  used = 0
  /** The messages this update runs, in order: none when none came (their actors wait). */
  run: Frame[] = []
  /** The updates their actors waited for buttons, still to catch up. */
  private owed = 0
  /** How uneven their messages have been lately: an update that found none adds one, and it fades. */
  private rough = 0
  /** Messages read since the last update: a machine that floods the server is not listened to. */
  private heard = 0
  /**
   * The messages waiting beyond the ones kept in hand, after this update took its own: told to
   * their machine with each snapshot. More than none for long means their clock runs faster
   * than the server's, and their machine skips an update of its own (`Guesting.ease`).
   */
  spare = 0
  /** What they hold now, as the scripts read it. */
  private held: Held = NO_HELD
  private device: Held['device']
  private keys: Held['keys']
  /** When anything came from them last (a guest silent for GONE_MS is gone). */
  aliveAt = performance.now()
  readonly since = this.aliveAt
  /** When the last snapshot (or beat) went to them. */
  sentAt = 0
  /** The last snapshot they said they have, and the ones sent since, by number. */
  ack = -1
  readonly sent = new Map<number, Parts>()
  /**
   * The last whole snapshot, sent on the reliable channel: they will have it, so the next ones
   * are differences from it until they confirm one. (A whole snapshot is large: on the fast
   * channel, losing any of its pieces would lose it all, and every try would be another.)
   */
  whole = -1
  /** The sounds heard in the snapshots they have not acknowledged: [snapshot, sounds]. */
  readonly sounds: [number, [string, number, number, number][]][] = []
  /** What they felt in those: [snapshot, strength, updates]. */
  readonly rumbles: [number, number, number][] = []

  constructor(readonly peer: Peer) {}

  /**
   * Their buttons for the next update: the next message, in order, and more of them when their
   * actors have updates to catch up. Returns what the scripts see them hold.
   */
  take(): Held {
    this.run = []
    this.heard = 0
    this.rough *= 0.99
    const hand = Math.min(MOST_IN_HAND, IN_HAND + Math.floor(this.rough))
    // Gone quiet (their page hidden, the connection failing): they hold nothing any more,
    // what was waiting is too old to play, and their actors go on without them (so nothing
    // is owed: `controlFrames`).
    this.silent = ++this.quiet > SILENT
    if (this.silent) {
      for (const n of this.frames.keys()) if (n > this.used) this.used = n
      this.frames.clear()
      this.shownAt.clear()
      this.owed = 0
      this.spare = 0
      this.held = { buttons: [], device: this.device, keys: this.keys }
      return this.held
    }
    const late = this.frames.size - hand - 1 - this.owed
    if (late > MOST_BEHIND) {
      const order = [...this.frames.keys()].sort((a, b) => a - b)
      for (const n of order.slice(0, late)) {
        this.frames.delete(n)
        this.shownAt.delete(n)
        this.used = n
      }
    }
    let most = 1
    while (this.frames.size && most > 0) {
      // In order; one lost for good (a later one is here) is passed over.
      let n = this.used + 1
      if (!this.frames.has(n)) {
        n = Infinity
        for (const k of this.frames.keys()) if (k < n) n = k
      }
      const held = this.frames.get(n)!
      this.frames.delete(n)
      this.used = n
      this.run.push({ n, held, shown: this.shownAt.get(n) })
      this.shownAt.delete(n)
      this.held = held
      most--
      // Behind (their actors waited for buttons): caught up while more are waiting than kept in hand.
      if (most === 0 && this.owed > 0 && this.frames.size > hand && this.run.length <= CATCH_UP) {
        this.owed--
        most++
      }
    }
    if (!this.run.length) {
      this.owed = Math.min(this.owed + 1, MOST_OWED)
      // (No higher than it is of use: one long stall is not a line that comes in bursts for good.)
      this.rough = Math.min(this.rough + 1, MOST_IN_HAND)
    }
    this.spare = Math.max(0, this.frames.size - hand)
    // The first of them is read now, as every player's buttons; the others are fed in turn as
    // their control()s run (`controlFrames`). With none, they hold what they held.
    return this.run.length ? this.run[0].held : this.held
  }

  /**
   * A message of buttons, the `n`th, with the ones before it again (`frames`, the newest
   * first): they come in any order, and one already here or run changes nothing. Each is
   * [buttons as bits (BUTTONS' order), pointers ([id, x, y, down (1 or 0)] each)]. `device` is a
   * place in DEVICES, `keys` what their letter keys print (LETTER_BUTTONS' order). What a guest
   * sends is checked: they could send anything.
   */
  input(n: unknown, frames: unknown, device: unknown, keys: unknown, ack: unknown, shown: unknown) {
    // Only a snapshot that was sent can be confirmed: anything else would make every next one whole.
    if (typeof ack === 'number' && ack > this.ack && this.sent.has(ack)) this.ack = ack
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || !Array.isArray(frames)) return
    const sh = typeof shown === 'number' && Number.isFinite(shown) ? shown : undefined
    const d = typeof device === 'number' ? DEVICES[device] : undefined
    // A character per key, as a prompt writes it: anything else is not a keyboard's.
    const k = typeof keys === 'string' && [...keys].length === LETTER_BUTTONS.length && !/[\s\p{C}]/u.test(keys) ? keys : undefined
    this.device = d ?? this.device
    this.keys = k ?? this.keys
    for (let i = 0; i < Math.min(frames.length, RESENT + 1); i++) {
      const at = n - i
      if (at <= this.used || this.frames.has(at)) continue
      const f = frames[i]
      if (!Array.isArray(f)) continue
      const bits = Number(f[0]) | 0
      const pointers: PointerAt[] = []
      if (Array.isArray(f[1])) {
        for (const p of f[1].slice(0, MAX_POINTERS)) {
          if (!Array.isArray(p) || !p.slice(0, 3).every(Number.isFinite)) continue
          const [id, x, y, down] = p as number[]
          pointers.push({ id: Math.trunc(id), x: Math.trunc(clamp(x)), y: Math.trunc(clamp(y)), down: down === 1 })
        }
      }
      this.frames.set(at, { buttons: BUTTONS.filter((_, b) => bits & (1 << b)), pointers, device: this.device, keys: this.keys })
      // A message sent again left an update earlier each time: the others were shown one earlier too.
      if (sh !== undefined) this.shownAt.set(at, sh - i)
      // Only buttons that are new say the guest is there: the same ones again say nothing.
      this.quiet = 0
    }
  }

  /** Whether a message of theirs is read: not a huge one, and not more than a machine playing sends. */
  listens(text: string): boolean {
    return text.length <= LONGEST_MESSAGE && ++this.heard <= MOST_HEARD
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

let hosting: { code: string; open: boolean } | null = null
/** The room being opened, while the meeting point has not answered. */
let opening: Promise<string> | null = null
/** Counts the times online play stopped (`shutdownNet`): an answer from before is too late. */
let session = 0
const guests = new Set<Guest>()
/** Each snapshot sent gets the next number: guests acknowledge by it (updates start again at a restart). */
let sequence = 0
/** Bytes sent to guests (or received by this guest) per update, averaged: the play bar shows it. */
let bytesPerUpdate = 0

async function openRoom(key?: string): Promise<string> {
  if (!network) throw new Error('Playing online is not available here.')
  const started = session
  const code = await network.host(await gameVersion(), welcome, () => {
    if (hosting?.code === code) hosting.open = false
  }, key === undefined ? undefined : { key, players: () => guests.size })
  if (started !== session) throw new Error('net.host(): the game stopped.')
  hosting = { code, open: true }
  return code
}

/**
 * @internal A server with nobody at it (`lucarne host`) is open by itself, for as long as it
 * runs: no script asks. `key` is the server's own, kept by its computer: it opens the same room,
 * under the same code, every time. `said` gets the code; `failed` why the room could not be
 * opened, tried again a moment later.
 */
export function hostAlone(key: string, said: (code: string) => void, failed: (why: string) => void) {
  const started = session
  const keep = () => {
    if (started !== session) return
    if (!hosting?.open && !opening) {
      const made = (opening = openRoom(key))
      made.then(said, (err: Error) => started === session && failed(err.message)).finally(() => {
        if (opening === made) opening = null
      })
    }
    setTimeout(keep, 1000)
  }
  keep()
}

/**
 * A message as the other machine wrote it: an object, or null for anything else. Another
 * machine may send anything at all, and nothing it sends may stop this one's game.
 */
function read(text: string): Record<string, unknown> | null {
  try {
    const msg: unknown = JSON.parse(text)
    return msg !== null && typeof msg === 'object' && !Array.isArray(msg) ? (msg as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** A guest connected: they become a player when they say hello. */
function welcome(peer: Peer) {
  // Anyone with the code can connect: what a guest sends is short, and nothing longer is read.
  peer.limit?.(LONGEST_MESSAGE)
  let strangers = 0
  for (const other of guests) if (!other.number) strangers++
  if (strangers >= MOST_STRANGERS) {
    peer.close(JSON.stringify({ t: 'refused', why: 'The game is busy: try again in a moment.' }))
    return
  }
  peer = lined(peer)
  const g = new Guest(peer)
  guests.add(g)
  beat ??= setInterval(beatGuests, BEAT_MS)
  peer.onControl = (text) => {
    g.aliveAt = performance.now()
    const msg = g.listens(text) ? read(text) : null
    if (!msg) return
    if (msg.t === 'hello' && !g.number) {
      try {
        g.number = addPlayer(String(msg.id ?? 'guest').slice(0, 64), () => g.take(), readLanguages(msg.languages), true).number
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
    const msg = g.listens(text) ? read(text) : null
    if (msg?.t === 'in') g.input(msg.n, msg.f, msg.d, msg.k, msg.ack, msg.sh)
  }
  peer.onClose = () => g.gone()
}

/** Ticks while guests are online, even when the game is paused. */
let beat: ReturnType<typeof setInterval> | null = null

/**
 * The server keeps in touch: a guest who got nothing for a while gets a beat (the game is
 * paused, not lost), and a guest silent for GONE_MS (or who never said hello) is let go.
 */
function beatGuests() {
  const now = performance.now()
  for (const g of [...guests]) {
    if (now - g.aliveAt > GONE_MS || (!g.number && now - g.since > HELLO_MS)) g.part()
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

function guestOf(p: Player): Guest | null {
  if (!p.remote) return null
  for (const g of guests) if (g.number === p.number) return g
  return null
}

/** The machine's own player has one message of buttons per update, numbered 0 (nothing guesses it). */
const OWN = [0]

/**
 * The messages of buttons a player's `control()`s run with in this update (see `runControls`
 * in world.ts): a guest's, each fed to their input in turn, with the others where their screen
 * showed them (seen.ts).
 */
export function* controlFrames(p: Player): Iterable<number> {
  const g = guestOf(p)
  if (!g) {
    yield* OWN
    return
  }
  // Silent: what is theirs plays on with nothing held, as a player's who left (a bullet in
  // the air lands, a cooldown runs out). Their machine guesses nothing meanwhile.
  if (g.silent) {
    yield 0
    return
  }
  // The others are where their screen showed them when each message left: no further back
  // than a screen can be behind the last snapshot they confirmed, whatever the message says.
  const now = currentUpdate()
  const least = g.ack === -1 ? now : now - (sequence - g.ack) - MOST_SHOWN_BEHIND
  for (let i = 0; i < g.run.length; i++) {
    const f = g.run[i]
    // The first is in their input already (`take`, as every player's buttons are read).
    if (i) p.input.feed(f.held)
    if (f.shown !== undefined) rewind(p, Math.max(f.shown, least))
    try {
      yield ++g.count
    } finally {
      restore()
    }
  }
}

/** After each update: every guest gets their snapshot, what they heard and felt, their music, their loops and their volume. */
export function sendSnapshots() {
  if (!guests.size) return
  remember()
  const seq = ++sequence
  const tick = currentUpdate()
  const epoch = scriptsGeneration()
  let bytes = 0
  for (const g of guests) {
    const p = g.number ? playerNumbered(g.number) : null
    if (!p) continue
    // What the game holds that cannot be sent stops the game, naming the field: never one guest alone.
    const parts = snapshotFor(p, seq)
    try {
      // From the last snapshot they confirmed, else from the last whole one (on its way, sure
      // to arrive), else a whole snapshot, on the reliable channel.
      const from = g.sent.has(g.ack) ? g.ack : g.sent.has(g.whole) ? g.whole : -1
      const base = from === -1 ? null : g.sent.get(from)!
      // What their own control() played, their machine played already (see replica.ts).
      const heard = heardBy(p).filter((h) => h.by !== p).map((h) => [h.sound.name, Math.round(h.volume * 100) / 100, Math.round(h.pan * 100) / 100, h.start ? 1 : 0] as [string, number, number, number])
      g.sounds.push([seq, heard])
      while (g.sounds.length && (g.sounds[0][0] <= g.ack || g.sounds.length > KEPT)) g.sounds.shift()
      const felt = feltBy(p)
      if (felt) g.rumbles.push([seq, Math.round(felt.strength * 100) / 100, felt.updates])
      while (g.rumbles.length && (g.rumbles[0][0] <= g.ack || g.rumbles[0][0] <= seq - KEPT)) g.rumbles.shift()
      const v = p.volume
      const volume = v.all === 1 && v.music === 1 && v.sounds === 1 ? undefined : [v.all, v.music, v.sounds].map((x) => Math.round(x * 100) / 100)
      const loops = loopsBy(p)
      const sounds = g.sounds.filter(([, list]) => list.length)
      const packet = JSON.stringify({ t: 'snap', u: seq, b: from, k: tick, e: epoch, i: g.used, c: g.count, q: g.spare || undefined, d: diff(base, parts), s: sounds.length ? sounds : undefined, m: p.music?.name ?? null, l: loops.length ? loops : undefined, v: volume, r: g.rumbles.length ? g.rumbles : undefined })
      if (base) g.peer.sendPlay(packet)
      else {
        g.peer.sendControl(packet)
        g.whole = seq
      }
      g.sentAt = performance.now()
      bytes += packet.length
      g.sent.set(seq, parts)
      for (const k of g.sent.keys()) if ((k < g.ack || k < seq - KEPT) && k !== g.whole) g.sent.delete(k)
      // A whole snapshot they have long confirmed past, or that is too old to build on, is let go.
      if (g.whole !== -1 && (g.whole < g.ack || g.whole < seq - KEPT)) {
        g.sent.delete(g.whole)
        g.whole = -1
      }
    } catch (err) {
      // One guest's connection never stops the game (a snapshot it cannot take): that guest
      // goes back to its own game, the others play on.
      console.error(`A guest (player ${g.number}) could not be sent their snapshot: they leave.`, err)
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
  resetSnapshots()
  resetSeen()
  watching?.leave()
  network?.shutdown()
}

/** How the connection is doing, for the play bar. */
export function netStats(): { role: 'host' | 'guest' | null; code: string | null; guests: number; bytes: number; behind: number; ping: number; ahead: number } {
  return { role: hosting ? 'host' : watching ? 'guest' : null, code: net.code, guests: guests.size, bytes: Math.round(bytesPerUpdate), behind: watching?.behind ?? 0, ping: watching?.ping ?? 0, ahead: watching?.ahead ?? 0 }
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
  const peer = lined(await network.join(code.trim().toUpperCase(), await gameVersion()))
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
      const msg = read(text)
      clearTimeout(timer)
      if (msg?.t === 'welcome' && Number.isInteger(msg.number)) resolve(msg.number as number)
      else {
        // Refused (full), or a goodbye: the host waits for this side to close.
        peer.close()
        reject(new Error(typeof msg?.why === 'string' ? msg.why : 'The host refused.'))
      }
    }
    peer.onClose = () => {
      clearTimeout(timer)
      reject(new Error('The connection was lost.'))
    }
    peer.sendControl(JSON.stringify({ t: 'hello', id: localId(), languages: localLanguages() }))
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

/** This machine as a guest: its copy of the server's world, its guess, and the buttons it sends. */
export class Guesting {
  /** Called once when the visit ends. */
  onEnd: (why: Ended) => void = () => {}
  /** The copy of the server's world, and the guess (see replica.ts). */
  readonly replica: Replica
  private latest: Snap | null = null
  /** The snapshots that came, by number: the next ones are differences from one of them. */
  private readonly have = new Map<number, Parts>()
  /** The snapshots on this machine's own steady clock (see playout.ts): what the others are shown from. */
  private readonly playout = new Playout<Snap>()
  private shown: Snap | null = null
  /** Something changed since the copy was last built: a snapshot came, or buttons were read. */
  private stale = true
  /** This machine's messages of buttons the server has not run yet (and the last it ran), oldest first. */
  private readonly frames: Frame[] = []
  /** Each message of buttons is numbered, from 1. */
  private inputs = 0
  /** This machine's own updates: when the last one was, and the time owed to the next. */
  private clock = 0
  private owed = 0
  private soundsDone = -1
  private rumblesDone = -1
  /**
   * What is heard with each snapshot, until it is shown: the sounds, the song, the loops and
   * the volume. A sound plays with what made it, not when its snapshot came, a little earlier.
   */
  private readonly sounds = new Map<number, [string, number, number, number][]>()
  private readonly songs = new Map<number, [string | null, Volumes, HeardLoop[]]>()
  private readonly rumbles = new Map<number, Rumble>()
  /** When each recent message of buttons left, by number: the server's answer says how long the way there and back is. */
  /** An update of this machine's is skipped (see `receive`): its clock runs ahead of the server's. */
  private ease = false
  private easedAt = 0
  /** The fewest messages the server said it had to spare, over the `told` snapshots since it was last asked. */
  private spare = Infinity
  private told = 0
  private readonly sentAt = new Map<number, number>()
  private measured = -1
  private way = 0
  /** When anything came from the server last: silence for LOST_MS ends the visit. */
  private heardAt = performance.now()
  private lastSent = 0
  private readonly beat: ReturnType<typeof setInterval>
  private over = false

  constructor(
    private readonly peer: Peer,
    /** Its player number in the server's game. */
    readonly number: number,
  ) {
    this.replica = new Replica(number)
    peer.onPlay = (text) => this.hear(text)
    peer.onControl = (text) => this.hear(text)
    peer.onClose = () => this.end('lost')
    // Also while this page is hidden (no frames then, but timers, slowed): the server hears this
    // machine is still there, and this machine notices a server gone quiet.
    this.beat = setInterval(() => {
      const now = performance.now()
      if (now - this.heardAt > LOST_MS) {
        this.peer.close()
        this.end('lost')
      } else if (now - this.lastSent >= BEAT_MS) this.send(now)
    }, BEAT_MS)
  }

  /** The picture this machine shows (the AI handle's `picture()`). */
  get picture() {
    return this.replica.picture
  }

  /** A message from the server: a snapshot, a beat, or the goodbye. */
  hear(text: string) {
    if (this.over) return
    this.heardAt = performance.now()
    const msg = read(text)
    if (msg?.t === 'bye') {
      // The server waits for this side to close.
      this.peer.close()
      this.end('closed')
    } else if (msg?.t === 'snap' && [msg.u, msg.b, msg.k, msg.e, msg.i, msg.c].every(Number.isInteger)) this.receive(msg as unknown as Packet, text.length)
  }

  private receive(msg: Packet, size: number) {
    const newest = this.latest?.seq ?? -1
    // Late: not shown. A whole snapshot is kept all the same: the next ones are made from it.
    if (msg.u <= newest && msg.b !== -1) return
    const base = msg.b === -1 ? null : this.have.get(msg.b)
    if (base === undefined) return
    const parts = apply(base, msg.d)
    this.have.set(msg.u, parts)
    if (msg.u <= newest) return
    for (const k of this.have.keys()) if (k < msg.u - KEPT) this.have.delete(k)
    const now = performance.now()
    const snap: Snap = { seq: msg.u, tick: msg.k, epoch: msg.e, ack: msg.i, count: msg.c, parts, mine: ownedIn(parts, this.number) }
    this.latest = snap
    this.stale = true
    this.playout.add(msg.u, snap, now)
    bytesPerUpdate = bytesPerUpdate * 0.95 + size * 0.05
    // The way there and back: from a message of buttons leaving to the snapshot made with it.
    if (msg.i > this.measured) {
      const left = this.sentAt.get(msg.i)
      if (left !== undefined) this.way = this.way ? this.way * 0.9 + (now - left) * 0.1 : now - left
      this.measured = msg.i
    }
    // More of this machine's messages wait on the server than it keeps in hand, in every
    // snapshot for a while: this machine's clock is the faster one. It skips an update of its
    // own, or they would pile up there, each one later than the last. (Only snapshots made
    // since the last skip count: the ones before it do not know of it yet.)
    if (msg.i >= this.easedAt) {
      this.spare = Math.min(this.spare, msg.q ?? 0)
      if (++this.told >= (this.spare >= 3 ? EASE_SOON : EASE_AFTER)) {
        if (this.spare > 0) {
          this.ease = true
          this.easedAt = this.inputs + 1
        }
        this.told = 0
        this.spare = Infinity
      }
    }
    // The buttons the server ran are no longer played again (the last one says what was held before).
    while (this.frames.length && this.frames[0].n < msg.i) this.frames.shift()
    for (const [seq, list] of msg.s ?? []) {
      if (seq <= this.soundsDone) continue
      this.sounds.set(seq, list)
      this.soundsDone = seq
    }
    for (const [seq, strength, updates] of msg.r ?? []) {
      if (seq <= this.rumblesDone) continue
      this.rumbles.set(seq, { strength, updates })
      this.rumblesDone = seq
    }
    const [all, music, sounds] = msg.v ?? [1, 1, 1]
    this.songs.set(msg.u, [msg.m, { all, music, sounds }, msg.l ?? []])
    // Not shown for long (this page hidden): what was not heard by then never will be.
    for (const k of this.sounds.keys()) if (k < msg.u - KEPT) this.sounds.delete(k)
    for (const k of this.songs.keys()) if (k < msg.u - KEPT) this.songs.delete(k)
    for (const k of this.rumbles.keys()) if (k < msg.u - KEPT) this.rumbles.delete(k)
  }

  /**
   * This machine's own updates up to `now`, 60 a second: each reads the buttons held, numbers
   * them, sends them and keeps them to be played again. `whole`: the display's frames fall on
   * updates evenly, and each frame is exactly one or more of them (see `pace` in runner.ts).
   * Returns how far `now` is between the last update and the next, 0 to 1.
   */
  advance(now: number, period?: number): number {
    if (!this.clock) this.clock = now
    const delta = Math.min(now - this.clock, STEP * 5)
    this.clock = now
    this.owed = period === undefined ? this.owed + delta : Math.round((this.owed + Math.round(delta / period) * period) / period) * period
    while (this.owed >= STEP - 1e-6) {
      this.owed -= STEP
      if (this.ease) this.ease = false
      else this.press(now)
    }
    return period === STEP ? 1 : Math.min(1, Math.max(0, this.owed / STEP))
  }

  /** One update of this machine: the buttons held now are the next message. */
  press(now: number) {
    if (this.over) return
    const held = heldLocal()
    this.frames.push({ n: ++this.inputs, held: { buttons: [...held.buttons], pointers: (held.pointers ?? []).map((p) => ({ ...p })), device: held.device, keys: held.keys } })
    // The server stopped answering: the oldest are let go, the guess goes no further.
    while (this.frames.length > KEPT) this.frames.shift()
    this.stale = true
    this.send(now)
  }

  /** Sends the last messages of buttons (the newest, and the ones before it again), and what this machine has and shows. */
  private send(now: number) {
    if (this.over) return
    this.lastSent = now
    const list: [number, number[][]?][] = []
    for (let i = this.frames.length - 1; i >= 0 && list.length <= RESENT; i--) {
      const f = this.frames[i]
      if (f.n !== this.inputs - list.length) break
      let bits = 0
      for (const b of f.held.buttons) bits |= 1 << BUTTONS.indexOf(b as Button)
      list.push(f.held.pointers?.length ? [bits, f.held.pointers.map((p) => [p.id, p.x, p.y, p.down ? 1 : 0])] : [bits])
    }
    const held = this.frames[this.frames.length - 1]?.held
    // The time it really leaves (`now` may be when the frame began).
    if (list.length) {
      this.sentAt.set(this.inputs, performance.now())
      this.sentAt.delete(this.inputs - 240)
    }
    try {
      this.peer.sendPlay(JSON.stringify({ t: 'in', n: this.inputs, f: list, d: held?.device ? DEVICES.indexOf(held.device) : undefined, k: held?.keys, ack: this.latest?.seq ?? -1, sh: this.shown?.tick }))
    } catch {
      // The connection is closing: the visit ends with it.
    }
  }

  /**
   * Makes the copy show what is due at `now` (`period`: the display's, when updates fall on it
   * evenly, see playout.ts), and what goes with it is heard. Returns how far the others are
   * between the two snapshots shown, or null before the first snapshot.
   */
  show(now: number, period?: number): number | null {
    const due = this.playout.at(now, period)
    if (!due || !this.latest) return null
    const snap = due.picture
    if (snap !== this.shown || this.stale) {
      this.shown = snap
      this.stale = false
      this.replica.build(snap, this.latest, this.frames)
    }
    const u = snap.seq
    // In update order (the order they came). Half a second late is too late: they are dropped.
    for (const [seq, list] of this.sounds) {
      if (seq > u) break
      this.sounds.delete(seq)
      if (seq <= u - 30) continue
      for (const [name, volume, pan, start] of list) {
        const s = findSound(name)
        if (!s) continue
        if (start) s.sound(volume, pan)
        else s.move(volume, pan)
      }
    }
    for (const [seq, rumble] of this.rumbles) {
      if (seq > u) break
      this.rumbles.delete(seq)
      if (seq > u - 30) feel(rumble)
    }
    let heard: [string | null, Volumes, HeardLoop[]] | undefined
    for (const [seq, mix] of this.songs) {
      if (seq > u) break
      heard = mix
      this.songs.delete(seq)
    }
    if (heard) {
      hearVolumes(heard[1])
      hearMusic(heard[0])
      hearLoops(heard[2])
    }
    return due.alpha
  }

  /** How far behind the quickest snapshots this machine shows the others, in milliseconds. */
  get behind() {
    return this.playout.behind
  }

  /** How long this machine's buttons take to the server and back, in milliseconds. */
  get ping() {
    return Math.round(this.way)
  }

  /** How many messages of buttons the guess plays again: how far ahead of the server this machine shows its own player. */
  get ahead() {
    return this.replica.ahead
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
    if (watching === this) watching = null
    stopMusic()
    stopRumble()
    ended = why
    this.onEnd(why)
  }
}

/**
 * A snapshot as sent: its number, the one it is made from (-1: none), the server's update and
 * game, the last message of buttons it ran, what changed, the sounds, the music, the loops
 * (left out when there are none) and the volume (all, music, sounds; left out when all three
 * are 1).
 */
interface Packet {
  t: 'snap'
  u: number
  b: number
  k: number
  e: number
  i: number
  /** How many messages of buttons of this player the server has run. */
  c: number
  /** The messages of buttons the server has beyond the ones it keeps in hand, when there are any. */
  q?: number
  d: Delta
  s?: [number, [string, number, number, number][]][]
  m: string | null
  l?: HeardLoop[]
  v?: [number, number, number]
  /** The rumbles not yet acknowledged, when there are any: [snapshot, strength, updates]. */
  r?: [number, number, number][]
}

/** Forgets the last visit's end (a new Play). */
export function resetNet() {
  ended = null
}
