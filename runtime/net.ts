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
// their own sounds and music. A guest's machine runs none of the game's code: it paints the
// pictures it is sent (see wire.ts) with its own copy of the game's sprites, and plays the
// sounds it is told. So a guest feels the time its buttons take to reach the host and the
// picture to come back; a bad connection only ever hurts its owner.
//
// When the host stops, or sends a guest away (`net.leave(player)`), or the connection is
// lost, the guest's game starts again from scratch, and `net.ended` says why.

import { BUTTONS, readKeyboard, type Button, type Held } from './input'
import { heardBy } from './hearing'
import { hearMusic, stopMusic } from './music'
import { checkChange } from './phase'
import { pictureOf, type Picture } from './pictures'
import { addPlayer, localId, playerNumbered, removePlayer, type Player } from './players'
import { Waiting, type Script } from './scripts'
import type { Call } from './screen'
import { findSound } from './sounds'
import { apply, diff, fromWire, toWire, type Delta, type Wire } from './wire'

// --- What carries the messages -----------------------------------------------------

/** One machine connected to another: a reliable channel, and a fast one that may lose messages. */
export interface Peer {
  /** Sends on the reliable channel: never lost, in order. */
  sendControl(text: string): void
  /** Sends on the play channel: never resent (a late picture is worth nothing), in any order. */
  sendPlay(text: string): void
  onControl: (text: string) => void
  onPlay: (text: string) => void
  /** The connection ended (`lost`: it was not closed by the other side). */
  onClose: (lost: boolean) => void
  close(): void
}

/** What makes connections: WebRTC through a meeting point (webrtc.ts), or the tests' own. */
export interface Network {
  /** Opens a room for this version of the game: its code. Each guest comes through `onPeer`. */
  host(version: string, onPeer: (peer: Peer) => void): Promise<string>
  /** No more guests: the code stops working. */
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
/** The version of the game: guests of another version cannot join. */
let gameVersion = ''
let watcher: Watcher | null = null

/** Sets what makes connections, and the version of the game (the editor, at each Play). */
export function setNetwork(n: Network | null, version: string) {
  network = n
  gameVersion = version
}

/** Sets what happens when this machine joins a game (the runner). */
export function setWatcher(w: Watcher | null) {
  watcher = w
}

// --- The game's side -----------------------------------------------------------------

/** Waits for something done outside the game (a connection), at the start of an update. */
class Pending<T> extends Waiting {
  settled = false
  value: T | undefined
  error: unknown = null
  constructor(
    promise: Promise<T>,
    private readonly name: string,
  ) {
    super()
    promise.then(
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
    const w = new Pending(openRoom(), 'net.host()')
    yield w
    if (w.error) throw w.error
    return w.value!
  },

  /**
   * Joins the game hosted under `code`. On success, this machine's game stops and it shows
   * the host's: the script never goes on. Throws when it cannot (no game with that code,
   * another version of the game, full, no connection): the message says why.
   */
  *join(code: string): Script<void> {
    if (typeof code !== 'string' || !code.trim()) throw new Error('net.join(code): the code is text, as net.host() gave it.')
    if (hosting) throw new Error('net.join(): this game is hosting: it cannot join another.')
    const w = new Pending(joinRoom(code), 'net.join()')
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

  /** Sends a guest away (a "leave" in their menu, or the host's choice): their machine goes back to its own game. */
  leave(player: Player) {
    checkChange('net.leave()')
    for (const g of guests) if (g.number === player.number) g.part()
  },

  /** The code guests join with while hosting, else null. */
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

/** A guest of this game, as the host knows it. */
class Guest {
  /** Their player's number, once they said hello. */
  number = 0
  /** What they hold now, and what they pressed since the last update (a quick tap counts). */
  private held: Held = { buttons: [] }
  private pressed = new Set<Button>()
  /** The last picture they said they have, and the ones sent since, by number. */
  ack = -1
  readonly sent = new Map<number, Wire>()
  /** The sounds heard in the pictures they have not acknowledged: [picture, sounds]. */
  readonly sounds: [number, [string, number, number, number][]][] = []

  constructor(readonly peer: Peer) {}

  /** Their buttons for the next update: what they hold, and what they tapped since. */
  take(): Held {
    const buttons = new Set(this.held.buttons)
    for (const b of this.pressed) buttons.add(b)
    this.pressed.clear()
    return { buttons, stick: this.held.stick }
  }

  input(bits: number, stick: { x: number; y: number } | null, ack: number) {
    const buttons = BUTTONS.filter((_, i) => bits & (1 << i))
    for (const b of buttons) this.pressed.add(b)
    this.held = { buttons, stick }
    if (ack > this.ack) this.ack = ack
  }

  /** Ends their visit: they go back to their own game. */
  part() {
    this.peer.sendControl(JSON.stringify({ t: 'bye' }))
    this.peer.close()
    this.gone()
  }

  gone() {
    if (!guests.delete(this)) return
    if (this.number && playerNumbered(this.number)) removePlayer(this.number)
  }
}

let hosting: { code: string; open: boolean } | null = null
const guests = new Set<Guest>()
/** Each picture sent gets the next number: guests acknowledge by it (updates start again at a restart). */
let sequence = 0
/** Bytes sent to guests (or received by this guest) per update, averaged: the play bar shows it. */
let bytesPerUpdate = 0

async function openRoom(): Promise<string> {
  if (!network) throw new Error('Playing online needs `lucarne dev`: there is no meeting point here.')
  const code = await network.host(gameVersion, welcome)
  hosting = { code, open: true }
  return code
}

/** A guest connected: they become a player when they say hello. */
function welcome(peer: Peer) {
  const g = new Guest(peer)
  guests.add(g)
  peer.onControl = (text) => {
    const msg = JSON.parse(text) as { t: string; id?: string }
    if (msg.t === 'hello' && !g.number) {
      try {
        g.number = addPlayer(String(msg.id ?? 'guest'), () => g.take()).number
      } catch (err) {
        peer.sendControl(JSON.stringify({ t: 'refused', why: (err as Error).message }))
        peer.close()
        guests.delete(g)
        return
      }
      peer.sendControl(JSON.stringify({ t: 'welcome', number: g.number }))
    }
  }
  peer.onPlay = (text) => {
    const msg = JSON.parse(text) as { t: string; b: number; sx?: number; sy?: number; ack: number }
    if (msg.t === 'in') g.input(msg.b, msg.sx === undefined ? null : { x: msg.sx, y: msg.sy ?? 0 }, msg.ack)
  }
  peer.onClose = () => g.gone()
}

/** After each update: every guest gets their picture, what they heard, and their music. */
export function sendPictures() {
  if (!guests.size) return
  const seq = ++sequence
  let bytes = 0
  for (const g of guests) {
    const p = g.number ? playerNumbered(g.number) : null
    if (!p) continue
    const pic = pictureOf(p)
    if (!pic) continue
    const w = toWire(pic)
    const base = g.sent.get(g.ack) ?? null
    const heard = heardBy(p).map((h) => [h.sound.name, Math.round(h.volume * 100) / 100, Math.round(h.pan * 100) / 100, h.start ? 1 : 0] as [string, number, number, number])
    g.sounds.push([seq, heard])
    while (g.sounds.length && (g.sounds[0][0] <= g.ack || g.sounds.length > 120)) g.sounds.shift()
    const packet = JSON.stringify({ t: 'pic', u: seq, b: base ? g.ack : -1, d: diff(base, w), s: g.sounds.filter(([, list]) => list.length), m: p.music?.name ?? null })
    g.peer.sendPlay(packet)
    bytes += packet.length
    g.sent.set(seq, w)
    for (const k of g.sent.keys()) if (k < g.ack || k < seq - 120) g.sent.delete(k)
  }
  bytesPerUpdate = bytesPerUpdate * 0.95 + bytes * 0.05
}

/** Ends hosting and every visit: the game stopped. */
export function shutdownNet() {
  for (const g of [...guests]) {
    g.peer.sendControl(JSON.stringify({ t: 'bye' }))
    g.peer.close()
  }
  guests.clear()
  hosting = null
  watching?.leave()
  network?.shutdown()
}

/** How the connection is doing, for the play bar. */
export function netStats(): { role: 'host' | 'guest' | null; code: string | null; guests: number; bytes: number } {
  return { role: hosting ? 'host' : watching ? 'guest' : null, code: net.code, guests: guests.size, bytes: Math.round(bytesPerUpdate) }
}

// --- Joining -----------------------------------------------------------------------------

let watching: Guesting | null = null

async function joinRoom(code: string): Promise<void> {
  if (!network) throw new Error('Playing online needs `lucarne dev`: there is no meeting point here.')
  if (!watcher) throw new Error('net.join(): no game is running here.')
  const peer = await network.join(code.trim().toUpperCase(), gameVersion)
  const number = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      peer.close()
      reject(new Error('The host did not answer.'))
    }, 10000)
    peer.onControl = (text) => {
      const msg = JSON.parse(text) as { t: string; number?: number; why?: string }
      clearTimeout(timer)
      if (msg.t === 'welcome') resolve(msg.number!)
      else {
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
  ended = null
  const view = new Guesting(peer, number)
  watching = view
  watcher.watch(view)
}

/** This machine as a guest: what it shows and hears of the host's game, and the buttons it sends. */
export class Guesting {
  /** The picture to paint now, and when it came (the painter goes from the last to it). */
  picture: Picture | null = null
  arrivedAt = 0
  /** Called once when the visit ends. */
  onEnd: (why: Ended) => void = () => {}
  private latest = -1
  private readonly have = new Map<number, Wire>()
  private readonly known = new Map<string, Call[]>()
  private soundsDone = -1
  private lastSent = 0
  private over = false

  constructor(
    private readonly peer: Peer,
    /** Its player number in the host's game. */
    readonly number: number,
  ) {
    peer.onPlay = (text) => this.receive(text)
    peer.onControl = (text) => {
      if ((JSON.parse(text) as { t: string }).t === 'bye') this.end('closed')
    }
    peer.onClose = (lost) => this.end(lost ? 'lost' : 'closed')
  }

  private receive(text: string) {
    const msg = JSON.parse(text) as { t: string; u: number; b: number; d: Delta; s: [number, [string, number, number, number][]][]; m: string | null }
    if (msg.t !== 'pic' || msg.u <= this.latest) return
    const base = msg.b === -1 ? null : this.have.get(msg.b)
    if (msg.b !== -1 && !base) return
    const w = apply(base ?? null, msg.d)
    this.have.set(msg.u, w)
    for (const k of this.have.keys()) if (k < msg.u - 120) this.have.delete(k)
    this.latest = msg.u
    if (this.known.size > 4000) this.known.clear()
    this.picture = fromWire(w, msg.u, this.known)
    this.arrivedAt = performance.now()
    bytesPerUpdate = bytesPerUpdate * 0.95 + text.length * 0.05
    for (const [seq, list] of msg.s) {
      if (seq <= this.soundsDone) continue
      for (const [name, volume, pan, start] of list) {
        const s = findSound(name)
        if (!s) continue
        if (start) s.sound(volume, pan)
        else s.move(volume, pan)
      }
      this.soundsDone = seq
    }
    hearMusic(msg.m)
  }

  /** Sends this machine's buttons, and the last picture it has (at most once per update's time). */
  sendInput(now: number) {
    if (this.over || now - this.lastSent < 1000 / 60 - 1) return
    this.lastSent = now
    const held = readKeyboard()
    let bits = 0
    for (const b of held.buttons) bits |= 1 << BUTTONS.indexOf(b)
    const msg: Record<string, number> = { b: bits, ack: this.latest }
    if (held.stick) {
      msg.sx = Math.round(held.stick.x * 100) / 100
      msg.sy = Math.round(held.stick.y * 100) / 100
    }
    this.peer.sendPlay(JSON.stringify({ t: 'in', ...msg }))
  }

  /** This machine leaves (■, or the window closes). */
  leave() {
    if (this.over) return
    this.peer.sendControl(JSON.stringify({ t: 'bye' }))
    this.peer.close()
    this.end('closed')
  }

  private end(why: Ended) {
    if (this.over) return
    this.over = true
    if (watching === this) watching = null
    stopMusic()
    ended = why
    this.onEnd(why)
  }
}

/** Forgets the last visit's end (a new Play). */
export function resetNet() {
  ended = null
}
