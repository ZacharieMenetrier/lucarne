// Several machines in one test: a server and its guests, each with its own copy of the engine,
// joined by connections that are late, uneven and lossy, on a clock the test moves.
//
// The engine keeps one game per copy of its modules, so each machine imports them anew
// (`machine()`). A game is written once, as a function of the engine it runs on (`lu`), and
// given to every machine: each then has the same classes, as two players have the same game.
//
//   const sim = new Sim()
//   const server = await host(sim, game, data)
//   const friend = await join(sim, server, game, data, { latency: 80, jitter: 20, loss: 0.1 })
//   friend.hold('right')
//   sim.run(1000)                       // a second passes on every machine
//
// Time is the test's: `performance.now()` reads `sim.now` on every machine, each machine's
// updates fall 60 times a second on it (each at its own moment), and a message leaves and
// arrives when the connection says. Nothing waits for real time.

import { vi } from 'vitest'
import type { GameData, GameModule } from '../runtime/engine'
import type { Button } from '../runtime/input'
import type { Network, Peer } from '../runtime/net/net'

const STEP = 1000 / 60
/** The time outside the test's clock, in milliseconds (taken before any test puts its own clock in its place). */
export const real = performance.now.bind(performance)

/** The engine a game is written against: what `import … from 'lucarne'` gives. */
export type Lucarne = typeof import('../runtime/index')
/** A game, for any machine. */
export type Game = (lu: Lucarne) => GameModule

/** A copy of the engine: its modules, imported anew. */
export async function machine() {
  vi.resetModules()
  const [lucarne, engine, input, net, players, world, time, scripts, maps, services, pictures, hearing, sounds, random, phase] = await Promise.all([
    import('../runtime/index'),
    import('../runtime/engine'),
    import('../runtime/input'),
    import('../runtime/net/net'),
    import('../runtime/players'),
    import('../runtime/world'),
    import('../runtime/time'),
    import('../runtime/scripts'),
    import('../runtime/maps'),
    import('../runtime/services'),
    import('../runtime/pictures'),
    import('../runtime/sound/hearing'),
    import('../runtime/sound/sounds'),
    import('../runtime/random'),
    import('../runtime/phase'),
  ])
  return { lucarne, engine, input, net, players, world, time, scripts, maps, services, pictures, hearing, sounds, random, phase }
}
export type Machine = Awaited<ReturnType<typeof machine>>

/** How a connection behaves, each way. */
export interface Line {
  /** Milliseconds a message takes, at least. */
  latency?: number
  /** Up to this many more, at random: messages on the play channel overtake each other. */
  jitter?: number
  /** The share of the play channel's messages that never arrive, 0 to 1. */
  loss?: number
  /** The share of the play channel's messages that arrive twice, 0 to 1. */
  twice?: number
  /** Every so often the line stops for a moment, and what was sent meanwhile arrives at once: [every, for], in milliseconds. */
  stalls?: [number, number]
  /**
   * This guest's display, in frames a second: its updates fall on its frames, one each, so a
   * display a little off 60 makes its clock run faster or slower than the server's.
   */
  display?: number
}

type End = Peer & { sent: number; bytes: number }

export class Sim {
  /** The time on every machine, in milliseconds. */
  now = 1000
  private readonly queue: { at: number; n: number; fn: () => void }[] = []
  private readonly clocks: { next: number; step: number; tick: () => void }[] = []
  private n = 0
  private seed: number

  /** `seed`: what the lines' luck comes from (the same seed, the same run). */
  constructor(seed = 12345) {
    this.seed = seed
    vi.spyOn(performance, 'now').mockImplementation(() => this.now)
  }

  /** A number from 0 to 1, the same sequence in every run. */
  random() {
    this.seed = (this.seed + 0x6d2b79f5) | 0
    let z = this.seed
    z = Math.imul(z ^ (z >>> 15), z | 1)
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61)
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296
  }

  private at(delay: number, fn: () => void) {
    this.queue.push({ at: this.now + delay, n: this.n++, fn })
  }

  /** Something done 60 times a second, from `phase` milliseconds on (a machine's updates). */
  every(tick: () => void, phase = 0, step = STEP) {
    this.clocks.push({ next: this.now + phase, step, tick })
  }

  /** The two ends of a connection: what one sends, the other gets, as the line allows. */
  link(line: Line = {}): [End, End] {
    const { latency = 0, jitter = 0, loss = 0, twice = 0, stalls } = line
    const born = this.now
    /** How long a message sent now waits for the line to move again. */
    const stalled = () => {
      if (!stalls) return 0
      const into = (this.now - born) % stalls[0]
      return into < stalls[1] ? stalls[1] - into : 0
    }
    interface Wire extends Peer {
      sent: number
      bytes: number
      other: Wire
      closed: boolean
      last: number
    }
    const make = () => {
      const end: Wire = {
        sent: 0,
        bytes: 0,
        onControl: (_: string) => {},
        onPlay: (_: string) => {},
        onClose: () => {},
        other: null as unknown as Wire,
        closed: false,
        /** The reliable channel keeps its order: a message never arrives before the one sent before it. */
        last: 0,
        sendControl: (text: string) => {
          if (end.closed) throw new Error('closed')
          const at = Math.max(end.last, this.now + latency + this.random() * jitter)
          end.last = at
          this.at(at - this.now, () => end.other.onControl(text))
        },
        sendPlay: (text: string) => {
          if (end.closed) throw new Error('closed')
          end.sent++
          end.bytes += text.length
          if (this.random() < loss) return
          const times = this.random() < twice ? 2 : 1
          for (let i = 0; i < times; i++) this.at(stalled() + latency + this.random() * jitter, () => end.other.closed || end.other.onPlay(text))
        },
        close: (lastWord?: string) => {
          if (end.closed) return
          end.closed = true
          this.at(latency, () => {
            if (lastWord !== undefined) end.other.onControl(lastWord)
            if (end.other.closed) return
            end.other.closed = true
            end.other.onClose()
          })
        },
      }
      return end
    }
    const a = make()
    const b = make()
    a.other = b
    b.other = a
    return [a as unknown as End, b as unknown as End]
  }

  /** Lets `ms` milliseconds pass: every message due arrives, every machine runs its updates. */
  run(ms: number) {
    const end = this.now + ms
    for (;;) {
      let next = Infinity
      for (const q of this.queue) if (q.at < next) next = q.at
      for (const c of this.clocks) if (c.next < next) next = c.next
      if (next > end) break
      this.now = Math.max(this.now, next)
      const due = this.queue.filter((q) => q.at <= this.now).sort((p, q) => p.at - q.at || p.n - q.n)
      for (const q of due) this.queue.splice(this.queue.indexOf(q), 1)
      for (const q of due) q.fn()
      for (const c of this.clocks) {
        if (c.next > this.now) continue
        c.next += c.step
        c.tick()
      }
    }
    this.now = end
  }
}

/** A server: the machine that runs the game, with a player of its own unless `headless`. */
export async function host(sim: Sim, game: Game, data: GameData, options: { headless?: boolean } = {}) {
  const m = await machine()
  m.players.setHeadless(options.headless === true)
  m.players.resetSeats()
  let onPeer: ((p: Peer) => void) | null = null
  const network: Network = {
    async host(_version, peer) {
      onPeer = peer
      return 'KXQRA'
    },
    closeRoom() {},
    async join() {
      throw new Error('not here')
    },
    shutdown() {},
    servers: async () => [],
  }
  m.net.setNetwork(network, async () => 'v1')
  const mod = game(m.lucarne)
  await m.engine.playGame(data, async () => mod, 1)
  m.net.net.host().next()
  await new Promise((r) => setTimeout(r, 0))
  /** Updates run; and, when `sending` is given, how long each update's snapshots took, in real milliseconds (the bench). */
  const ran: { updates: number; sending?: number[] } = { updates: 0 }
  /** The game starting again (`game.restart()`), as the runner does it: no update meanwhile. */
  let restarting: Promise<void> | null = null
  sim.every(() => {
    if (restarting) return
    m.input.sampleInput()
    m.engine.updateGame()
    ran.updates++
    if (m.scripts.restartWanted()) restarting = m.engine.playGame(data, async () => mod, 2).then(() => void (restarting = null))
    else {
      const start = ran.sending ? real() : 0
      m.net.sendSnapshots()
      ran.sending?.push(real() - start)
    }
  })
  return {
    m,
    mod,
    ran,
    accept: (peer: Peer) => onPeer!(peer),
    /** Waits for a game starting again to have started. */
    restarted: async () => {
      await restarting
    },
    /** What the server's own player holds, until told otherwise. */
    hold: (...buttons: Button[]) => m.input.forceInput({ buttons }),
    stop: () => m.net.shutdownNet(),
  }
}
export type Host = Awaited<ReturnType<typeof host>>

let guests = 0

/** A guest: a machine with its own game, which joins the server's and shows it. */
export async function join(sim: Sim, server: Host, game: Game, data: GameData, line: Line = {}, phase = 5) {
  const m = await machine()
  m.players.setLocalPlayer(`friend-${++guests}`, ['en'])
  const mod = game(m.lucarne)
  await m.engine.playGame(data, async () => mod, 2)
  const [serverEnd, guestEnd] = sim.link(line)
  server.accept(serverEnd)
  // As the runner does when this machine joins (`Runner.watch`), and the visit starts with the
  // server's welcome: the first snapshot follows it at once.
  m.engine.emptyWorld()
  m.scripts.setScriptsInert(true)
  m.maps.resetMaps()
  m.world.placeSprites()
  m.input.forceInput({ buttons: [] })
  let number = 0
  let refused = ''
  let made: InstanceType<typeof m.net.Guesting> | null = null
  guestEnd.onControl = (text) => {
    const msg = JSON.parse(text) as { t: string; number?: number; why?: string }
    if (msg.t === 'welcome') {
      number = msg.number!
      made = new m.net.Guesting(guestEnd, number)
      m.world.setMachine(number)
    } else refused = msg.why ?? msg.t
  }
  guestEnd.sendControl(JSON.stringify({ t: 'hello', id: `friend-${guests}`, languages: ['en'] }))
  sim.run((line.latency ?? 0) * 2 + (line.jitter ?? 0) * 2 + 40)
  if (!made) throw new Error(`The server did not welcome the guest: ${refused || 'no answer'}.`)
  const view: InstanceType<typeof m.net.Guesting> = made
  let ended: string | null = null
  view.onEnd = (why) => (ended = why)
  /** How far the others are between two snapshots, at each of this machine's frames. */
  sim.every(
    () => {
      if (ended) return
      view.advance(sim.now, line.display ? STEP : undefined)
      view.show(sim.now, STEP)
    },
    phase,
    line.display ? 1000 / line.display : STEP,
  )
  return {
    m,
    mod,
    view,
    number,
    line: guestEnd,
    serverLine: serverEnd,
    get ended() {
      return ended
    },
    /** What this guest holds, until told otherwise. */
    hold: (...buttons: Button[]) => m.input.forceInput({ buttons }),
    /** The copies of this machine's world, of one class. */
    all: <T>(Type: abstract new (...a: any) => T): T[] => m.world.worldActors().filter((a) => a instanceof Type && !a.removed) as T[],
    leave: () => view.leave(),
  }
}
export type Guest = Awaited<ReturnType<typeof join>>
