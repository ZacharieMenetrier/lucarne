// Playing online: the meeting point, what goes over the network, and the host's side of a
// session (a guest is played by hand here; two browsers are tried in the editor itself).

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Meeting } from '../server/meet.mjs'
import { playGame, updateGame, type GameData, type GameModule } from '../runtime/engine'
import { sampleInput } from '../runtime/input'
import { inPhase } from '../runtime/phase'
import { net, sendPictures, setNetwork, shutdownNet, type Network, type Peer } from '../runtime/net'
import { pictureOf } from '../runtime/pictures'
import { joined, left, players, resetSeats } from '../runtime/players'
import { screen } from '../runtime/screen'
import { Service, use } from '../runtime/services'
import { type Script } from '../runtime/scripts'
import { emptySound } from '../runtime/sfx'
import { sound } from '../runtime/sounds'
import { sprite } from '../runtime/sprites'
import { apply, diff, fromWire, toWire, type Delta } from '../runtime/wire'
import { Actor, spawn } from '../runtime/world'

describe('the meeting point', () => {
  const meeting = () => new Meeting({ random: (() => { let i = 0; return () => ((i++ * 7) % 24) / 24 })() })

  it('opens rooms under 5 letters with no I or O, and lets in guests of the same version only', async () => {
    const m = meeting()
    const { code, key } = await m.handle('host', { version: 'v1' })
    expect(code).toMatch(/^[A-HJ-NP-Z]{5}$/)
    expect(key).toMatch(/^[0-9a-f]{16}$/)
    expect(await m.handle('join', { code: code.toLowerCase(), version: 'v1' })).toEqual({ guest: 'g1', ice: [] })
    await expect(m.handle('join', { code, version: 'v2' })).rejects.toMatchObject({ status: 409 })
    await expect(m.handle('join', { code: 'ZZZZZ', version: 'v1' })).rejects.toMatchObject({ status: 404 })
    // Closed: no more guests.
    await expect(m.handle('close', { code, key: 'nope' })).rejects.toMatchObject({ status: 403 })
    await m.handle('close', { code, key })
    await expect(m.handle('join', { code, version: 'v1' })).rejects.toMatchObject({ status: 404 })
  })

  it('passes messages between a host and its guests, waiting for them', async () => {
    const m = meeting()
    const { code, key } = await m.handle('host', { version: 'v1' })
    const { guest } = await m.handle('join', { code, version: 'v1' })
    const hostInbox = m.handle('inbox', { code, who: 'host', key })
    await m.handle('send', { code, from: guest, to: 'host', data: { sdp: 'offer' } })
    expect(await hostInbox).toEqual([{ from: guest, data: { sdp: 'offer' } }])
    await expect(m.handle('send', { code, from: 'host', to: guest, data: {} })).rejects.toMatchObject({ status: 403 })
    await m.handle('send', { code, from: 'host', key, to: guest, data: { sdp: 'answer' } })
    expect(await m.handle('inbox', { code, who: guest })).toEqual([{ from: 'host', data: { sdp: 'answer' } }])
    await m.handle('end', { code, key })
    await expect(m.handle('inbox', { code, who: guest })).rejects.toMatchObject({ status: 404 })
  })

  it('forgets a room whose host left', async () => {
    let now = 0
    const m = new Meeting({ now: () => now })
    const { code } = await m.handle('host', { version: 'v1' })
    now += 90000
    await expect(m.handle('join', { code, version: 'v1' })).rejects.toMatchObject({ status: 404 })
  })
})

const font = { name: 'm5x7', sheet: {} as CanvasImageSource, width: 128, height: 64, ink: (x: number) => x % 8 < 4 }
const sheet = {} as CanvasImageSource
const beep = () => {
  const s = emptySound()
  s.pitch[0] = 12
  return s
}
const data: GameData = {
  settings: { columns: 20, rows: 10, tileSize: 16 },
  sprites: [{ name: 'hero', frameWidth: 8, frameHeight: 8, durations: [100, 100], sheet }],
  fonts: [font],
  sounds: [{ name: 'beep', sound: beep() }],
  songs: [{ name: 'forest', song: { tempo: 120, time: '4/4', instruments: [] } }],
}

describe('pictures on the wire', () => {
  it('go as text by name, and come back the same, only what changed', async () => {
    class Hero extends Actor {
      draw() {
        screen.sprite(sprite('hero'), 0, 0, { flipX: true })
        screen.text('hi', 0, -8, '#fff')
      }
    }
    await playGame(data, async () => ({ actors: { hero: Hero } }), 1)
    const a = spawn(Hero, { x: 10, y: 20 })
    spawn(Hero, { x: 40, y: 20 })
    updateGame()
    const first = toWire(pictureOf(players[0])!)
    a.move(1.234, 0)
    updateGame()
    const second = toWire(pictureOf(players[0])!)
    const d = diff(first, second)
    // Only the hero that moved, and only where it is: it drew the same. (Moved between
    // updates, it jumps: shown where it is, with no in-between.)
    expect(d.at).toEqual([[0, 11.23, 20, 11.23, 20]])
    expect([d.calls, d.gone, d.ground, d.ui]).toEqual([[], [], undefined, undefined])
    const back = apply(first, JSON.parse(JSON.stringify(d)) as Delta)
    expect(back).toEqual(second)
    const pic = fromWire(back, 2, new Map())
    expect(pic.actors.map((x) => [x.x, x.calls.map((c) => c.op)])).toEqual([[11.23, ['sprite', 'text']], [40, ['sprite', 'text']]])
    expect(pic.actors[0].calls[0]).toMatchObject({ op: 'sprite', frame: 0, flip: true })
    // A whole picture: from nothing.
    expect(apply(null, diff(null, second))).toEqual(second)
  })
})

/** Two ends of a connection, in memory: what one sends, the other receives. */
function pair(): [Peer & { played: string[]; controls: string[] }, Peer & { played: string[]; controls: string[] }] {
  const make = () => ({
    played: [] as string[],
    controls: [] as string[],
    onControl: (_: string) => {},
    onPlay: (_: string) => {},
    onClose: (_: boolean) => {},
    other: null as unknown as { onControl: (t: string) => void; onPlay: (t: string) => void; onClose: (l: boolean) => void; controls: string[]; played: string[] },
    sendControl(text: string) {
      this.other.controls.push(text)
      this.other.onControl(text)
    },
    sendPlay(text: string) {
      this.other.played.push(text)
    },
    close() {
      this.other.onClose(false)
    },
  })
  const a = make()
  const b = make()
  a.other = b
  b.other = a
  return [a, b]
}

describe('hosting', () => {
  let onPeer: ((p: Peer) => void) | null = null
  const fake: Network = {
    async host(_version, peer) {
      onPeer = peer
      return 'KXQRA'
    },
    closeRoom() {},
    async join() {
      throw new Error('not here')
    },
    shutdown() {},
  }

  beforeEach(() => {
    resetSeats()
    setNetwork(fake, 'v1')
  })
  afterEach(() => shutdownNet())

  /** An update as the runner does it: the buttons, the update, then the guests' pictures. */
  function step(n = 1) {
    for (let i = 0; i < n; i++) {
      sampleInput()
      updateGame()
      sendPictures()
    }
  }

  it('gives a code, turns each guest into a player, sends their picture, sounds and music, and reads their buttons', async () => {
    const log: string[] = []
    class Hero extends Actor {
      draw() {
        screen.rect(0, 0, 2, 2, '#fff')
      }
    }
    class Game extends Service {
      code = ''
      create() {
        this.start(this.open())
        this.start(this.welcome())
        this.start(this.goodbye())
      }
      *open(): Script {
        this.code = yield* net.host()
      }
      *welcome(): Script {
        for (;;) {
          const p = yield* joined()
          log.push(`joined ${p.number} ${p.id}`)
          p.music = null
        }
      }
      *goodbye(): Script {
        for (;;) log.push(`left ${(yield* left()).number}`)
      }
      ui() {
        screen.text(`P${screen.viewer.number}`, 0, 0, '#fff')
      }
    }
    const mod: GameModule = { services: { game: Game }, actors: { hero: Hero } }
    await playGame(data, async () => mod, 1)
    await Promise.resolve()
    step(1)
    expect([use(Game).code, net.code]).toEqual(['KXQRA', 'KXQRA'])

    // A guest connects and says hello: player 2.
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id: 'friend' }))
    expect(guestEnd.controls.map((c) => JSON.parse(c))).toEqual([{ t: 'welcome', number: 2 }])
    expect(players.map((p) => p.number)).toEqual([1, 2])
    spawn(Hero, { x: 30, y: 30 })
    inPhase('update', () => {
      sound('beep').play()
      players[1].music = null
    })
    step(2)
    expect(log).toEqual(['joined 2 friend'])

    // What the guest received: a whole picture, then the difference from it once acknowledged.
    const packets = guestEnd.played.map((p) => JSON.parse(p))
    expect(packets[0]).toMatchObject({ t: 'pic', u: 1, b: -1, m: null })
    expect(packets[0].s).toEqual([[1, [['beep', 1, 0, 1]]]])
    const w = apply(null, packets[0].d)
    expect(w.ui).toBe(JSON.stringify([['t', 'P2', 0, 0, '#fff', 'm5x7']]))

    // The guest holds "right" and says it has picture 1: the next one is a difference.
    hostEnd.onPlay(JSON.stringify({ t: 'in', b: 0b10, ack: 1 }))
    step(1)
    expect(players[1].input.x).toBe(1)
    const third = JSON.parse(guestEnd.played[2])
    expect(third).toMatchObject({ u: 3, b: 1 })
    expect(toWire(pictureOf(players[1])!)).toEqual(apply(w, third.d))
    // The sound heard in picture 1 is acknowledged: it is not sent again.
    expect(third.s).toEqual([])

    // A quick tap between two updates still counts.
    hostEnd.onPlay(JSON.stringify({ t: 'in', b: 0b10000, ack: 3 }))
    hostEnd.onPlay(JSON.stringify({ t: 'in', b: 0, ack: 3 }))
    step(1)
    expect(players[1].input.pressed('action')).toBe(true)

    // The guest leaves.
    guestEnd.close()
    step(1)
    expect(log).toEqual(['joined 2 friend', 'left 2'])
    expect(players.map((p) => p.number)).toEqual([1])
  })

  it('sends a guest away when the game says so', async () => {
    await playGame(data, async () => ({}), 1)
    const s = net.host()
    s.next()
    await Promise.resolve()
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id: 'friend' }))
    let closed = false
    guestEnd.onClose = () => (closed = true)
    inPhase('update', () => net.leave(players[1]))
    expect(guestEnd.controls.map((c) => JSON.parse(c).t)).toEqual(['welcome', 'bye'])
    expect(closed).toBe(true)
    expect(players.map((p) => p.number)).toEqual([1])
  })
})
