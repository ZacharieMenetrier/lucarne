// Playing online: the meeting point, what goes over the network, and the host's side of a
// session (a guest is played by hand here; two browsers are tried in the editor itself).

import { DEFAULT_SETTINGS } from '../runtime/game'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BODY_LIMIT, Meeting } from '../server/meet.mjs'
import handler, { Rooms, STUN } from '../server/worker.mjs'
import { playGame, updateGame, type GameData, type GameModule } from '../runtime/engine'
import { BUTTONS, listenInput, sampleInput } from '../runtime/input'
import { inPhase } from '../runtime/phase'
import { net, sendPictures, setNetwork, setWatcher, shutdownNet, type Network, type Peer } from '../runtime/net/net'
import { pictureOf } from '../runtime/pictures'
import { addPlayer, joined, left, players, resetSeats } from '../runtime/players'
import { screen } from '../runtime/screen'
import { Service, use } from '../runtime/services'
import { type Script, type ScriptHandle } from '../runtime/scripts'
import { emptySound } from '../runtime/sound/sfx'
import { sound } from '../runtime/sound/sounds'
import { sprite } from '../runtime/sprites'
import { shader } from '../runtime/shader'
import { flag, number } from '../runtime/values'
import { apply, diff, fromWire, toWire, type Delta } from '../runtime/net/wire'
import { Actor, spawn } from '../runtime/world'
import { WebNetwork } from '../runtime/net/webrtc'
import { Playout } from '../runtime/net/playout'
import { Guesting } from '../runtime/net/net'
import { Runner } from '../runtime/runner'
import { fakeCanvas } from './browser'
import type { Picture } from '../runtime/pictures'

describe('the meeting point', () => {
  const meeting = () => new Meeting({ random: (() => { let i = 0; return () => ((i++ * 7) % 24) / 24 })() })

  it('opens rooms under 5 letters with no I or O, and lets in guests of the same version only', async () => {
    const m = meeting()
    const { code, key } = await m.handle('host', { version: 'v1' })
    expect(code).toMatch(/^[A-HJ-NP-Z]{5}$/)
    expect(key).toMatch(/^[0-9a-f]{32}$/)
    // A guest is known by a secret of its own, never guessed.
    const { guest, ice } = await m.handle('join', { code: code.toLowerCase(), version: 'v1' })
    expect([guest, ice]).toEqual([expect.stringMatching(/^[0-9a-f]{32}$/), []])
    expect((await m.handle('join', { code, version: 'v1' })).guest).not.toBe(guest)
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
  s.instruments = [{ instrument: 'soft', pitch: [12] }]
  return s
}
const data: GameData = {
  settings: { ...DEFAULT_SETTINGS, columns: 20, rows: 10, tileSize: 16 },
  sprites: [{ name: 'hero', frameWidth: 8, frameHeight: 8, durations: [100, 100], sheet }],
  fonts: [font],
  sounds: [{ name: 'beep', sound: beep() }],
  songs: [{ name: 'forest', song: { tempo: 120, time: '4/4', instruments: [] } }],
  texts: { languages: ['en', 'sv'], sections: [], texts: {}, about: {} },
}

describe('the meeting point, open to anyone', () => {
  const opened = async (m: Meeting) => {
    const { code, key } = await m.handle('host', { version: 'v1' })
    const { guest } = await m.handle('join', { code, version: 'v1' })
    return { code, key, guest }
  }

  it('passes messages only from the host and the guests who joined, guests to the host alone', async () => {
    const m = new Meeting()
    const { code, key, guest } = await opened(m)
    const { guest: other } = await m.handle('join', { code, version: 'v1' })
    // Someone who did not join (or guesses a name) can neither speak nor read.
    await expect(m.handle('send', { code, from: 'g1', to: 'host', data: {} })).rejects.toMatchObject({ status: 403 })
    await expect(m.handle('inbox', { code, who: 'g1' })).rejects.toMatchObject({ status: 403 })
    // A guest speaks with the host only, and the host only with guests who joined.
    await expect(m.handle('send', { code, from: guest, to: other, data: {} })).rejects.toMatchObject({ status: 403 })
    await expect(m.handle('send', { code, from: 'host', key, to: 'someone', data: {} })).rejects.toMatchObject({ status: 404 })
    await m.handle('send', { code, from: 'host', key, to: guest, data: { sdp: 'answer' } })
    expect(await m.handle('inbox', { code, who: guest })).toEqual([{ from: 'host', data: { sdp: 'answer' } }])
  })

  it('limits what one address does, the rooms, the joins and the messages waiting', async () => {
    const m = new Meeting()
    for (let i = 0; i < 10; i++) await m.handle('host', { version: 'v1' }, '1.2.3.4')
    await expect(m.handle('host', { version: 'v1' }, '1.2.3.4')).rejects.toMatchObject({ status: 429 })
    await m.handle('host', { version: 'v1' }, '5.6.7.8')
    // Codes tried: 30 a minute.
    for (let i = 0; i < 30; i++) await m.handle('join', { code: 'ZZZZZ', version: 'v1' }, '9.9.9.9').catch(() => {})
    await expect(m.handle('join', { code: 'ZZZZZ', version: 'v1' }, '9.9.9.9')).rejects.toMatchObject({ status: 429 })

    // Messages waiting in one inbox, and joins of one room.
    const n = new Meeting()
    const room = await opened(n)
    for (let i = 0; i < 100; i++) await n.handle('send', { code: room.code, from: room.guest, to: 'host', data: { i } })
    await expect(n.handle('send', { code: room.code, from: room.guest, to: 'host', data: {} })).rejects.toMatchObject({ status: 429 })
    for (let i = 0; i < 63; i++) await n.handle('join', { code: room.code, version: 'v1' }, `c${i}`)
    await expect(n.handle('join', { code: room.code, version: 'v1' }, 'c-last')).rejects.toMatchObject({ status: 429 })
  })

  it('opens a forgotten room again under its code, for its own host only', async () => {
    const m = new Meeting()
    const { code, key } = await m.handle('host', { version: 'v1' })
    // Asked again while it is there: the same room.
    expect(await m.handle('host', { version: 'v1', code, key })).toMatchObject({ code, key })
    // Someone else asking for that code gets another.
    expect((await m.handle('host', { version: 'v1', code, key: '0'.repeat(32) })).code).not.toBe(code)
    // Forgotten (a restart): its host gets it back.
    ;(m as unknown as { rooms: Map<string, unknown> }).rooms.delete(code)
    expect(await m.handle('host', { version: 'v1', code, key })).toMatchObject({ code, key })
  })

  it('answers a slow reader at once when a newer one asks', async () => {
    vi.useFakeTimers()
    try {
      const m = new Meeting()
      const { code, key } = await m.handle('host', { version: 'v1' })
      const first = m.handle('inbox', { code, who: 'host', key })
      const second = m.handle('inbox', { code, who: 'host', key })
      expect(await first).toEqual([])
      await vi.advanceTimersByTimeAsync(20000)
      expect(await second).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the meeting point as a Worker', () => {
  const worker = () => {
    const rooms = new Rooms()
    const env = { ROOMS: { idFromName: () => 'rooms', get: () => rooms } }
    const post = (route: string, body: string, ip = '1.2.3.4') =>
      handler.fetch(new Request(`https://meet.example/${route}`, { method: 'POST', body, headers: { 'CF-Connecting-IP': ip } }), env)
    return post
  }

  it('refuses large requests before the rooms see them, and limits by address', async () => {
    const post = worker()
    expect((await post('host', JSON.stringify({ version: 'v1', pad: 'x'.repeat(70 * 1024) }))).status).toBe(413)
    expect((await post('host', '{nope')).status).toBe(400)
    for (let i = 0; i < 10; i++) expect((await post('host', JSON.stringify({ version: 'v1' }))).status).toBe(200)
    expect((await post('host', JSON.stringify({ version: 'v1' }))).status).toBe(429)
    expect((await post('host', JSON.stringify({ version: 'v1' }), '5.6.7.8')).status).toBe(200)
  })

  it('takes a request as large as its limit, however it is sent, and nothing larger', async () => {
    const env = { ROOMS: { idFromName: () => 'rooms', get: () => new Rooms() } }
    const sized = (size: number) => JSON.stringify({ version: 'v1', pad: '' }).replace('""', `"${'x'.repeat(size - JSON.stringify({ version: 'v1', pad: '' }).length)}"`)
    // In pieces, with no Content-Length: only reading it tells its size.
    const streamed = (body: string) => new Request('https://meet.example/host', { method: 'POST', body: new Blob([body]).stream(), duplex: 'half' } as RequestInit)
    expect((await handler.fetch(streamed(sized(BODY_LIMIT)), env)).status).toBe(200)
    expect((await handler.fetch(streamed(sized(BODY_LIMIT + 1)), env)).status).toBe(413)
  })

  it('answers a browser that asks first whether another site may post, and nothing but posts', async () => {
    const env = { ROOMS: { idFromName: () => 'rooms', get: () => { throw new Error('the rooms were asked') } } }
    const asked = await handler.fetch(new Request('https://meet.example/host', { method: 'OPTIONS' }), env)
    expect([asked.status, asked.headers.get('Access-Control-Allow-Origin'), asked.headers.get('Access-Control-Allow-Headers')]).toEqual([200, '*', 'Content-Type'])
    const got = await handler.fetch(new Request('https://meet.example/host'), env)
    expect([got.status, got.headers.get('Access-Control-Allow-Origin')]).toEqual([405, '*'])
  })

  it('gives STUN servers only: nothing relays a game, so nothing is billed', async () => {
    const post = worker()
    const hosted = await (await post('host', JSON.stringify({ version: 'v1' }))).json()
    const joined = await (await post('join', JSON.stringify({ code: hosted.code, version: 'v1' }), '5.6.7.8')).json()
    expect([hosted.ice, joined.ice]).toEqual([STUN, STUN])
    expect(STUN.every((s) => s.urls.startsWith('stun:'))).toBe(true)
  })
})

describe('pictures on the wire', () => {
  it('go as text by name, and come back the same, only what changed', async () => {
    class Hero extends Actor {
      draw() {
        screen.sprite(sprite('hero').at(0, 0, true))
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
    expect(d.at).toEqual([[0, 11.23, 20, 11.23, 20, 0]])
    expect([d.calls, d.gone, d.ground, d.ui, d.world, d.cells, d.plain]).toEqual([[], [], undefined, undefined, undefined, undefined, undefined])
    const back = apply(first, JSON.parse(JSON.stringify(d)) as Delta)
    expect(back).toEqual(second)
    const pic = fromWire(back, 2, new Map())
    expect(pic.actors.map((x) => [x.x, x.calls.map((c) => c.op)])).toEqual([[11.23, ['sprite', 'text']], [40, ['sprite', 'text']]])
    expect(pic.actors[0].calls[0]).toMatchObject({ op: 'sprite', frame: 0, flip: true })
    // A whole picture: from nothing.
    expect(apply(null, diff(null, second))).toEqual(second)
    // Which maps are in the world goes when it changes, for the guest to paint them.
    const copied = { ...second, world: '{"copies":[["room#1",41,0]],"removed":[]}' }
    expect(diff(second, copied).world).toBe(copied.world)
    expect(apply(second, diff(second, copied))).toEqual(copied)
    expect(fromWire(copied, 3, new Map()).world).toBe(copied.world)
    // Changed cells go when they change or come into sight, and a cell no longer sent is plain.
    const dug = { ...copied, cells: new Map([['room 3', '[["farm",3,0]]'], ['room 4', '[]']]) }
    const later = { ...copied, cells: new Map([['room 3', '[["farm",4,0]]']]) }
    expect(diff(copied, dug).cells).toEqual([['room 3', '[["farm",3,0]]'], ['room 4', '[]']])
    expect(diff(dug, dug).cells).toBe(undefined)
    const d2 = diff(dug, later)
    expect([d2.cells, d2.plain]).toEqual([[['room 3', '[["farm",4,0]]']], ['room 4']])
    expect(apply(dug, JSON.parse(JSON.stringify(d2)) as Delta)).toEqual(later)
    expect(fromWire(later, 4, new Map()).cells).toEqual(later.cells)
  })
  it('send a shader by name and the values given, a sprite among them by name, and the actor again when they change', async () => {
    const flash = 'uniform float since;\nuniform vec4 tint = vec4(1.0);\nuniform vec2 wind;\nuniform bool on;\nuniform sampler2D mask;\nvec4 draw(vec2 at) { return tint; }\n'
    class Hero extends Actor.with({ hitAt: number(0) }) {
      draw() {
        const s = shader('flash').with({ since: this.hitAt, wind: { x: 0.5, y: -1 }, on: true, mask: sprite('hero', 1).at(0, 0, true) })
        screen.sprite(sprite('hero'), s)
        screen.panel(sprite('hero'), 0, 0, 20, 10, s)
        screen.rect(0, 0, 4, 4, s.with({ tint: '#ff000080' }))
        screen.text('hi', 0, -8, s)
        screen.clear(s)
      }
    }
    await playGame({ ...data, shaders: [{ name: 'flash', source: flash }] }, async () => ({ actors: { hero: Hero } }), 1)
    const a = spawn(Hero, { x: 10, y: 20, hitAt: 1 / 3 })
    updateGame()
    const first = toWire(pictureOf(players[0])!)
    expect(JSON.parse(first.calls.get(0)!)[0]).toEqual(['s', 'hero', 0, 0, 0, 0, ['flash', { since: 0.333333, wind: { x: 0.5, y: -1 }, on: true, mask: ['hero', 1, 1] }]])
    const calls = fromWire(first, 1, new Map()).actors[0].calls
    expect(calls.map((c) => c.op)).toEqual(['sprite', 'panel', 'rect', 'text', 'clear'])
    const back = calls[0].op === 'sprite' ? calls[0].shader! : null
    expect(back?.name).toBe('flash')
    expect(back?.values).toMatchObject({ since: 0.333333, on: true, wind: { x: 0.5, y: -1 } })
    expect(back?.values.mask).toMatchObject({ name: 'hero', frame: 1, flipX: true })
    expect(calls[2].op === 'rect' && typeof calls[2].color !== 'string' && calls[2].color.values.tint).toBe('#ff000080')
    // Drawn the same: not sent again. Another value: the actor's calls go again.
    updateGame()
    expect(diff(first, toWire(pictureOf(players[0])!)).calls).toEqual([])
    a.hitAt = 2
    updateGame()
    expect(diff(first, toWire(pictureOf(players[0])!)).calls.map(([order]) => order)).toEqual([0])
  })

  it('send screen.set values as a call, exactly, and the actor again when they change', async () => {
    class Hero extends Actor.with({ depth: number(0) }) {
      draw() {
        screen.set({ depth: this.depth, lit: true })
        screen.sprite(sprite('hero'))
      }
    }
    const values = { depth: number(0), lit: flag(false) }
    await playGame(data, async () => ({ actors: { hero: Hero }, render: () => {}, values }), 1)
    const a = spawn(Hero, { x: 10, y: 20, depth: 1 / 3 })
    updateGame()
    const first = toWire(pictureOf(players[0])!)
    // Exact, unlike a shader's six digits: a value may be what things are sorted by.
    expect(JSON.parse(first.calls.get(0)!)[0]).toEqual(['v', { depth: 1 / 3, lit: true }])
    const calls = fromWire(first, 1, new Map()).actors[0].calls
    expect(calls[0]).toEqual({ op: 'set', values: { depth: 1 / 3, lit: true } })
    updateGame()
    expect(diff(first, toWire(pictureOf(players[0])!)).calls).toEqual([])
    a.depth = 2
    updateGame()
    expect(diff(first, toWire(pictureOf(players[0])!)).calls.map(([order]) => order)).toEqual([0])
  })
})

/** Two ends of a connection, in memory: what one sends, the other receives. */
function pair(): [Peer & { played: string[]; controls: string[]; closed: boolean }, Peer & { played: string[]; controls: string[]; closed: boolean }] {
  const make = () => ({
    played: [] as string[],
    controls: [] as string[],
    onControl: (_: string) => {},
    onPlay: (_: string) => {},
    onClose: () => {},
    other: null as unknown as { onControl: (t: string) => void; onPlay: (t: string) => void; onClose: () => void; controls: string[]; played: string[]; closed: boolean },
    sendControl(text: string) {
      this.other.controls.push(text)
      this.other.onControl(text)
    },
    sendPlay(text: string) {
      this.other.played.push(text)
    },
    closed: false,
    /**
     * As a real connection: the last word arrives, then the other side hears the end, unless it
     * closed already (on the last word). A side never hears its own close.
     */
    close(lastWord?: string) {
      if (this.closed) return
      this.closed = true
      if (lastWord !== undefined) {
        this.other.controls.push(lastWord)
        this.other.onControl(lastWord)
      }
      if (this.other.closed) return
      this.other.closed = true
      this.other.onClose()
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
    setNetwork(fake, async () => 'v1')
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
    await new Promise((r) => setTimeout(r, 0))
    step(1)
    expect([use(Game).code, net.code]).toEqual(['KXQRA', 'KXQRA'])

    // A guest connects and says hello: player 2.
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id: 'friend', languages: ['sv-SE', 'not a tag'] }))
    expect(guestEnd.controls.map((c) => JSON.parse(c))).toEqual([{ t: 'welcome', number: 2 }])
    expect(players.map((p) => p.number)).toEqual([1, 2])
    expect(players[1].seat.languages).toEqual(['sv-SE'])
    expect(players[1].language).toBe('sv')
    spawn(Hero, { x: 30, y: 30 })
    inPhase('update', () => {
      sound('beep').play()
      players[1].music = null
    })
    step(2)
    expect(log).toEqual(['joined 2 friend'])

    // What the guest received: a whole picture on the reliable channel, then on the fast one
    // the differences from it (sure to arrive), with the sounds not yet acknowledged.
    const whole = JSON.parse(guestEnd.controls[1])
    expect(whole).toMatchObject({ t: 'pic', u: 1, b: -1, m: null })
    // At 1, 1, 1, the volume is not sent.
    expect(whole.v).toBeUndefined()
    expect(whole.s).toEqual([[1, [['beep', 1, 0, 1]]]])
    const w = apply(null, whole.d)
    expect(w.ui).toBe(JSON.stringify([['t', 'P2', 0, 0, '#fff', 'm5x7']]))
    const second = JSON.parse(guestEnd.played[0])
    expect(second).toMatchObject({ t: 'pic', u: 2, b: 1 })
    expect(second.s).toEqual([[1, [['beep', 1, 0, 1]]]])

    // The guest holds "right" and says it has picture 1: the next one is a difference from it.
    hostEnd.onPlay(JSON.stringify({ t: 'in', n: 1, b: 0b10, ack: 1 }))
    step(1)
    expect(players[1].input.x).toBe(1)
    const third = JSON.parse(guestEnd.played[1])
    // It says which of their messages it was made with: the guest knows how long its buttons took.
    expect(second.i).toBe(-1)
    expect(third).toMatchObject({ u: 3, b: 1, i: 1 })
    expect(toWire(pictureOf(players[1])!)).toEqual(apply(w, third.d))
    // The sound heard in picture 1 is acknowledged: it is not sent again.
    expect(third.s).toEqual([])

    // What loops goes with every picture while it does, and is left out otherwise.
    expect(third.l).toBeUndefined()
    const rain = inPhase('update', () => players[1].loop(sound('beep')))
    step(2)
    expect(guestEnd.played.slice(-2).map((t) => JSON.parse(t).l)).toEqual([[['beep', 1, 0]], [['beep', 1, 0]]])
    inPhase('update', () => rain.stop())

    // The guest's volume, set by the game (their options menu), goes with their picture.
    inPhase('update', () => (players[1].volume.music = 0.3))
    step(1)
    expect(JSON.parse(guestEnd.played.at(-1)!).v).toEqual([1, 0.3, 1])

    // A quick tap between two updates still counts.
    hostEnd.onPlay(JSON.stringify({ t: 'in', n: 2, b: 0b10000, ack: 3 }))
    hostEnd.onPlay(JSON.stringify({ t: 'in', n: 3, b: 0, ack: 3 }))
    step(1)
    expect(players[1].input.pressed('south')).toBe(true)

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
    await new Promise((r) => setTimeout(r, 0))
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

  /** A guest connected and said hello: their end of the connection. */
  function guestJoins(id = 'friend') {
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id }))
    return { hostEnd, guestEnd }
  }

  async function hostGame() {
    await playGame(data, async () => ({}), 1)
    const s = net.host()
    s.next()
    await new Promise((r) => setTimeout(r, 0))
  }

  it('keeps the latest buttons of a guest, and lets them go when the guest goes quiet', async () => {
    let now = 1000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      await hostGame()
      const { hostEnd } = guestJoins()
      const send = (n: number, b: number) => hostEnd.onPlay(JSON.stringify({ t: 'in', n, b, ack: -1 }))
      // "right" held (3), then let go (4); the older message comes last and changes nothing.
      send(3, 0b10)
      step(1)
      expect(players[1].input.x).toBe(1)
      send(4, 0)
      send(2, 0b10)
      step(1)
      expect(players[1].input.x).toBe(0)
      // Held, then nothing more comes (a hidden page, a lost connection): let go.
      send(5, 0b10)
      step(1)
      expect(players[1].input.x).toBe(1)
      now += 100
      step(1)
      expect(players[1].input.x).toBe(1)
      now += 200
      step(1)
      expect(players[1].input.x).toBe(0)
      // Their pointers and device: a quick tap between two updates still counts, and what a
      // guest could send wrong (not numbers, too many fingers, an unknown device) is left out.
      now += 1
      const tap = (n: number, p: unknown, d: unknown) => hostEnd.onPlay(JSON.stringify({ t: 'in', n, b: 0, p, d, ack: -1 }))
      tap(6, [[7, 40, 20, 1], ['x', 1, 2, 1]], 5)
      tap(7, [[7, 41, 21, 0]], 5)
      step(1)
      const [finger] = players[1].input.pointers
      expect([players[1].input.pointers.length, finger.id, finger.x, finger.y, finger.pressed, players[1].input.device]).toEqual([1, 7, 41, 21, true, 'touch'])
      step(1)
      expect([finger.down, finger.released]).toEqual([false, true])
      tap(8, Array.from({ length: 50 }, (_, i) => [i, 0, 0, 1]), 99)
      step(1)
      expect([players[1].input.pointers.length, players[1].input.device]).toEqual([10, 'touch'])
      // What their keys print, for the prompts the host draws for them: one character per
      // letter button, or nothing changes.
      const keys = (n: number, k: unknown) => hostEnd.onPlay(JSON.stringify({ t: 'in', n, b: 0, d: 0, k, ack: -1 }))
      keys(9, 'WXQSAZ')
      step(1)
      expect(players[1].input.key('south')).toBe('W')
      keys(10, 'W\nQSAZ')
      keys(11, 'too long!')
      keys(12, 42)
      step(1)
      expect(players[1].input.key('south')).toBe('W')
    } finally {
      clock.mockRestore()
    }
  })

  it('sends away a guest who cannot take their picture, and plays on', async () => {
    await hostGame()
    const broken = guestJoins('broken')
    const fine = guestJoins('fine')
    broken.hostEnd.sendPlay = () => {
      throw new TypeError('Message too large')
    }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(() => step(2)).not.toThrow()
    } finally {
      errors.mockRestore()
    }
    // The whole picture went (reliable), the next could not.
    expect(broken.guestEnd.controls.map((c) => JSON.parse(c).t)).toEqual(['welcome', 'pic', 'bye'])
    expect(fine.guestEnd.controls.map((c) => JSON.parse(c).t)).toEqual(['welcome', 'pic'])
    expect(fine.guestEnd.played).toHaveLength(1)
    expect(players.map((p) => p.id)).toEqual(['local', 'fine'])
  })
})

describe('opening a room', () => {
  afterEach(() => shutdownNet())

  it('gives nothing to a game that stopped while the room was opening', async () => {
    let answer: (code: string) => void = () => {}
    setNetwork({ host: () => new Promise((r) => (answer = r)), closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {} }, async () => 'v1')
    await playGame(data, async () => ({}), 1)
    const s = net.host()
    s.next()
    shutdownNet()
    answer('KXQRA')
    await new Promise((r) => setTimeout(r, 0))
    expect(net.code).toBe(null)
  })

  it('opens a new room after net.close(), and when the meeting point forgot the room', async () => {
    vi.useFakeTimers()
    const meeting = new Meeting()
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const route = String(url).split('/').pop()!
      try {
        return new Response(JSON.stringify(await meeting.handle(route, JSON.parse(String(init!.body)))))
      } catch (err) {
        return new Response(JSON.stringify({ error: (err as Error).message }), { status: (err as { status: number }).status })
      }
    })
    try {
      let lost = 0
      const web = new WebNetwork('/meet')
      const first = await web.host('v1', () => {}, () => lost++)
      web.closeRoom()
      await vi.advanceTimersByTimeAsync(0)
      await expect(meeting.handle('join', { code: first, version: 'v1' })).rejects.toMatchObject({ status: 404 })
      const second = await web.host('v1', () => {}, () => lost++)
      expect(second).not.toBe(first)
      await expect(meeting.handle('join', { code: second, version: 'v1' })).resolves.toMatchObject({ guest: expect.any(String) })
      // The closed room is read a while longer (the guests joining it), then ended.
      await vi.advanceTimersByTimeAsync(16000)
      expect((meeting as unknown as { rooms: Map<string, unknown> }).rooms.has(first)).toBe(false)
      // The meeting point forgets the open room (it restarted): the host opens it again, under
      // the same code, and the players' code still works.
      const rooms = (meeting as unknown as { rooms: Map<string, { key: string }> }).rooms
      rooms.delete(second)
      await vi.advanceTimersByTimeAsync(21000)
      expect(lost).toBe(0)
      await expect(meeting.handle('join', { code: second, version: 'v1' })).resolves.toMatchObject({ guest: expect.any(String) })
      // Forgotten again, and another host took the code meanwhile: lost, and hosting again opens a new one.
      rooms.delete(second)
      await meeting.handle('host', { version: 'v1', code: second, key: 'f'.repeat(32) })
      await vi.advanceTimersByTimeAsync(21000)
      expect(lost).toBe(1)
      const third = await web.host('v1', () => {}, () => lost++)
      expect(third).not.toBe(second)
      web.shutdown()
      await vi.advanceTimersByTimeAsync(0)
      await expect(web.host('v1', () => {}, () => {})).rejects.toThrow('stopped')
    } finally {
      fetch.mockRestore()
      vi.useRealTimers()
    }
  })
  it("says which refusal it was: the meeting point's own limit, or Cloudflare's for the day", async () => {
    const answers: (() => Response | Promise<Response>)[] = [
      () => new Response(JSON.stringify({ error: 'Too many tries: wait a minute.' }), { status: 429 }),
      () => new Response('<html>Error 1027</html>', { status: 429 }),
      () => new Response(JSON.stringify({ error: 'The meeting point is full: try again later.' }), { status: 503 }),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answers.shift()!())
    try {
      const web = new WebNetwork('/meet')
      const host = () => web.host('v1', () => {}, () => {})
      await expect(host()).rejects.toThrow('Too many tries from here: wait a minute.')
      await expect(host()).rejects.toThrow('Online play is busy today: try again tomorrow.')
      await expect(host()).rejects.toThrow('The meeting point is full: try again later.')
      await expect(host()).rejects.toThrow('The meeting point could not be reached')
      web.shutdown()
    } finally {
      fetch.mockRestore()
    }
  })
})

describe('joining', () => {
  afterEach(() => {
    shutdownNet()
    setWatcher(null)
  })

  it('joins from the game\'s first update, as the runner starts it', async () => {
    let connected: (p: Peer) => void = () => {}
    setNetwork({ host: async () => 'X', closeRoom() {}, join: () => new Promise((r) => (connected = r)), shutdown() {} }, async () => 'v1')
    class Game extends Service {
      create() {
        this.start(this.joining())
      }
      *joining(): Script {
        yield* net.join('kxqra')
      }
    }
    const errors: unknown[] = []
    const r = new Runner(fakeCanvas(320, 176).canvas, (e) => errors.push(e), (seed) => playGame(data, async () => ({ services: { game: Game } }), seed), 1, { width: 320, height: 176 })
    await r.start()
    const [mine, host] = pair()
    host.onControl = (text) => {
      if (JSON.parse(text).t === 'hello') host.sendControl(JSON.stringify({ t: 'welcome', number: 2 }))
    }
    connected(mine)
    for (let i = 0; i < 5 && !r.watching; i++) await new Promise((done) => setTimeout(done, 0))
    expect(errors).toEqual([])
    expect(r.watching).toBe(true)
    r.stop()
  })

  it('lets the connection go when the script that joined was stopped', async () => {
    let connected: (p: Peer) => void = () => {}
    setNetwork({ host: async () => 'X', closeRoom() {}, join: () => new Promise((r) => (connected = r)), shutdown() {} }, async () => 'v1')
    const watched: Guesting[] = []
    setWatcher({ watch: (v) => watched.push(v) })
    let handle: ScriptHandle | null = null
    class Game extends Service {
      create() {
        handle = this.start(this.joining())
      }
      *joining(): Script {
        yield* net.join('kxqra')
      }
    }
    await playGame(data, async () => ({ services: { game: Game } }), 1)
    inPhase('update', () => handle!.stop())
    const [mine, host] = pair()
    let closed = false
    host.onClose = () => (closed = true)
    connected(mine)
    await new Promise((r) => setTimeout(r, 0))
    // A goodbye, so that the host closes at once: it never said hello.
    expect(closed).toBe(true)
    expect(host.controls.map((c) => JSON.parse(c).t)).toEqual(['bye'])
    expect(watched).toEqual([])
  })

  it('says goodbye when the game started again while the host welcomed it', async () => {
    let connected: (p: Peer) => void = () => {}
    setNetwork({ host: async () => 'X', closeRoom() {}, join: () => new Promise((r) => (connected = r)), shutdown() {} }, async () => 'v1')
    const watched: Guesting[] = []
    setWatcher({ watch: (v) => watched.push(v) })
    class Game extends Service {
      create() {
        this.start(this.joining())
      }
      *joining(): Script {
        yield* net.join('kxqra')
      }
    }
    await playGame(data, async () => ({ services: { game: Game } }), 1)
    const [mine, host] = pair()
    host.onControl = (text) => {
      if (JSON.parse(text).t !== 'hello') return
      // A new game meanwhile (a restart): nobody waits for this join any more.
      void playGame(data, async () => ({}), 2).then(() => host.sendControl(JSON.stringify({ t: 'welcome', number: 2 })))
    }
    connected(mine)
    await new Promise((r) => setTimeout(r, 10))
    expect(host.controls.map((c) => JSON.parse(c).t)).toEqual(['hello', 'bye'])
    expect(watched).toEqual([])
  })
})

describe('the guest\'s clock', () => {
  const STEP = 1000 / 60
  const pic = (u: number): Picture => ({ update: u, ms: 0, camera: { x: u, y: 0, fx: u - 1, fy: 0 }, ground: [], actors: [], ui: [], world: '{"copies":[],"removed":[]}', cells: new Map() })
  /** Where the camera is shown: steady motion moves it by 1 per update. */
  const shownX = (o: Playout, now: number) => {
    const s = o.at(now)!
    return s.picture.camera.fx + (s.picture.camera.x - s.picture.camera.fx) * s.alpha
  }

  it('shows pictures that arrive unevenly at a steady pace, never backwards', () => {
    let seed = 7
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const o = new Playout()
    // Each picture takes 30 ms, give or take 8, and every tenth one comes with the next.
    const arrivals: [number, number][] = []
    for (let u = 1; u <= 600; u++) arrivals.push([u, u * STEP + 30 + (rand() - 0.5) * 16])
    for (let i = 9; i < arrivals.length - 1; i += 10) arrivals[i][1] = arrivals[i + 1][1]
    arrivals.sort((a, b) => a[1] - b[1])
    const moves: number[] = []
    let last: number | null = null
    let next = 0
    for (let frame = 0; frame * STEP < 600 * STEP; frame++) {
      const now = 1000 / 120 + frame * STEP
      while (next < arrivals.length && arrivals[next][1] <= now) {
        o.add(arrivals[next][0], pic(arrivals[next][0]), arrivals[next][1])
        next++
      }
      if (!next) continue
      const x = shownX(o, now)
      if (last !== null) moves.push(x - last)
      last = x
    }
    // Past the first second (the clock learns how uneven they are): one update per frame.
    const settled = moves.slice(60, -30)
    // (A little slower for a frame, at most, when a picture came later than any before.)
    expect(Math.min(...settled)).toBeGreaterThan(0.85)
    expect(Math.max(...settled)).toBeLessThan(1.15)
    expect(Math.min(...moves)).toBeGreaterThanOrEqual(0)
    expect(o.behind).toBeGreaterThan(8)
    expect(o.behind).toBeLessThan(40)
  })

  it('shows each picture whole on a 60 Hz display, one per frame, as soon as it is due, whatever the frames\' phase', () => {
    let seed = 3
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const averages: number[] = []
    for (const whole of [true, false]) {
      const ages: number[] = []
      for (let phase = 0; phase < STEP; phase += 1) {
        const o = new Playout()
        const arrival = (u: number) => u * STEP + 20 + ((u * 7919) % 13) / 6.5 - 1
        let u = 0
        let before = -1
        for (let frame = 0; frame < 600; frame++) {
          // Frame times jitter by up to a millisecond.
          const now = phase + frame * STEP + (rand() - 0.5) * 1.6
          while (arrival(u + 1) <= now) o.add(u + 1, pic(u + 1), arrival(++u))
          if (!u) continue
          const shown = o.at(now, whole ? STEP : undefined)!
          if (frame < 120) continue
          if (whole) {
            // Never twice, never skipped.
            expect(shown.alpha).toBe(1)
            if (before >= 0) expect(shown.picture.update).toBe(before + 1)
            before = shown.picture.update
            ages.push(now - arrival(shown.picture.update))
          } else ages.push(now - arrival(shown.picture.update) + (1 - shown.alpha) * STEP)
        }
      }
      averages.push(ages.reduce((a, b) => a + b) / ages.length)
    }
    // How old what is seen is, after the picture came: whole, a few milliseconds of margin and
    // half a frame until the next one, on average; between two pictures, half an update more.
    expect(averages[0]).toBeLessThan(12)
    expect(averages[1] - averages[0]).toBeGreaterThan(6)
  })

  it('is not held back by a stall of the connection, but by pictures often late', () => {
    const o = new Playout()
    let u = 0
    // Steady, then a Wi-Fi stall: six pictures come together, 100 ms late.
    const arrival = (n: number) => (n >= 300 && n < 306 ? 306 * STEP + 100 : n * STEP + 20)
    for (let frame = 0; frame < 480; frame++) {
      const now = frame * STEP + 5
      while (u < 480 && arrival(u + 1) <= now) {
        const next = [...Array(6).keys()].map((k) => u + 1 + k).filter((n) => arrival(n) <= now)
        for (const n of next) o.add(n, pic(n), arrival(n))
        u = next.at(-1)!
      }
      if (u) o.at(now, STEP)
      if (frame > 330) expect(o.behind).toBeLessThan(6)
    }
    // Late often (one in five, by 30 ms): it waits for them.
    const late = new Playout()
    for (let n = 1; n <= 300; n++) {
      late.add(n, pic(n), n * STEP + 20 + (n % 5 ? 0 : 30))
      late.at(n * STEP + 20, STEP)
    }
    expect(late.behind).toBeGreaterThan(30)
  })

  it('starts over after a pause of the host', () => {
    const o = new Playout()
    for (let u = 1; u <= 60; u++) o.add(u, pic(u), u * STEP + 5)
    o.at(60 * STEP + 5)
    // Paused 3 seconds: it goes on at once from where it was, at a steady pace.
    const back = 60 * STEP + 3000
    const xs: number[] = []
    for (let k = 0; k < 4; k++) {
      o.add(61 + k, pic(61 + k), back + k * STEP)
      xs.push(shownX(o, back + k * STEP + 1))
    }
    expect(xs[0]).toBeGreaterThan(59)
    for (let k = 1; k < 4; k++) expect(xs[k] - xs[k - 1]).toBeCloseTo(1, 1)
  })
})

describe('a guest', () => {
  let now = 0
  beforeEach(() => {
    vi.useFakeTimers()
    now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('builds pictures on a whole one, keeps in touch, and notices a host gone quiet', async () => {
    await playGame(data, async () => ({}), 1)
    const [hostEnd, guestEnd] = pair()
    const view = new Guesting(guestEnd, 2)
    let why: string | null = null
    view.onEnd = (w) => (why = w)
    const first = { ms: 0, cam: [0, 0, 0, 0] as [number, number, number, number], ground: '[]', ui: '[]', world: '{"copies":[],"removed":[]}', cells: new Map(), at: new Map(), calls: new Map() }
    const second = { ...first, cam: [4, 0, 0, 0] as [number, number, number, number] }
    // A difference from a picture it has not got yet waits for nothing: it is left.
    guestEnd.onPlay(JSON.stringify({ t: 'pic', u: 2, b: 1, d: diff(first, second), s: [], m: null }))
    expect(view.picture).toBe(null)
    guestEnd.onControl(JSON.stringify({ t: 'pic', u: 1, b: -1, d: diff(null, first), s: [], m: null }))
    guestEnd.onPlay(JSON.stringify({ t: 'pic', u: 2, b: 1, d: diff(first, second), s: [], m: null }))
    expect(view.picture!.camera.x).toBe(4)
    // Hidden (no frames), it still tells the host it is there.
    now += 600
    vi.advanceTimersByTime(500)
    expect(hostEnd.played.map((p) => JSON.parse(p).t)).toEqual(['in'])
    // The host's beats keep it; silence does not.
    for (let i = 0; i < 10; i++) {
      now += 500
      guestEnd.onPlay('{"t":"beat"}')
      vi.advanceTimersByTime(500)
    }
    expect(why).toBe(null)
    let hostHeard = false
    hostEnd.onClose = () => (hostHeard = true)
    now += 5500
    vi.advanceTimersByTime(1000)
    expect(why).toBe('lost')
    expect(hostHeard).toBe(true)
  })

  it('sends a press at once, and knows how long its buttons take to be seen', async () => {
    await playGame(data, async () => ({}), 1)
    const listeners = new Map<string, (e: unknown) => void>()
    const w = window as unknown as { addEventListener: unknown }
    const before = w.addEventListener
    w.addEventListener = (type: string, fn: (e: unknown) => void) => listeners.set(type, fn)
    const key = (type: string) => listeners.get(type)!({ code: 'KeyZ', key: 'z', target: null, preventDefault() {} })
    try {
      listenInput({ canvas: fakeCanvas(10, 10).canvas, width: 10, height: 10 })
      const [hostEnd, guestEnd] = pair()
      const view = new Guesting(guestEnd, 2)
      const sent = () => hostEnd.played.map((p) => JSON.parse(p) as { n: number; b: number })
      now = 1000
      view.sendInput(now)
      // A press between two frames leaves now, not at the next frame; held, it repeats nothing.
      now = 1003
      key('keydown')
      key('keydown')
      now = 1005
      key('keyup')
      expect(sent().map((m) => [m.n, m.b])).toEqual([[1, 0], [2, 1 << BUTTONS.indexOf('south')], [3, 0]])
      // The host's picture made with the press comes back 40 ms after it left, and is shown.
      const pic = { ms: 0, cam: [0, 0, 0, 0] as [number, number, number, number], ground: '[]', ui: '[]', world: '{"copies":[],"removed":[]}', cells: new Map(), at: new Map(), calls: new Map() }
      now = 1043
      guestEnd.onControl(JSON.stringify({ t: 'pic', u: 1, b: -1, i: 2, d: diff(null, pic), s: [], m: null }))
      view.shownAt(now, 1000 / 60)
      expect(view.delay).toBe(40)
      view.leave()
      // Gone, it sends nothing more.
      key('keydown')
      expect(sent()).toHaveLength(3)
    } finally {
      w.addEventListener = before
      listenInput(null)
    }
  })

  it('closes at once when the host says goodbye', async () => {
    await playGame(data, async () => ({}), 1)
    const [hostEnd, guestEnd] = pair()
    const view = new Guesting(guestEnd, 2)
    let why: string | null = null
    view.onEnd = (w) => (why = w)
    hostEnd.close('{"t":"bye"}')
    expect(why).toBe('closed')
    expect(guestEnd.closed).toBe(true)
  })
})

describe('keeping in touch with guests', () => {
  let now = 0
  let onPeer: ((p: Peer) => void) | null = null
  beforeEach(async () => {
    vi.useFakeTimers()
    now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    resetSeats()
    setNetwork({ host: async (_v, p) => ((onPeer = p), 'KXQRA'), closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {} }, async () => 'v1')
    await playGame(data, async () => ({}), 1)
    const s = net.host()
    s.next()
    await vi.advanceTimersByTimeAsync(0)
  })
  afterEach(() => {
    shutdownNet()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('beats while paused, and lets go of a guest gone quiet, or who never said hello', () => {
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id: 'friend' }))
    const [silent, silentEnd] = pair()
    onPeer!(silent)
    // No update runs (paused): beats only.
    for (let i = 0; i < 2; i++) {
      now += 500
      vi.advanceTimersByTime(500)
    }
    expect(guestEnd.played.map((p) => JSON.parse(p).t)).toEqual(['beat', 'beat'])
    expect(silentEnd.played).toEqual([])
    now += 9500
    vi.advanceTimersByTime(500)
    expect(guestEnd.controls.map((c) => JSON.parse(c).t)).toEqual(['welcome', 'bye'])
    expect(silentEnd.controls.map((c) => JSON.parse(c).t)).toEqual(['bye'])
    expect(players.map((p) => p.number)).toEqual([1])
  })

  it('tells apart two windows of one machine', () => {
    for (const id of ['local', 'friend', 'friend']) {
      const [hostEnd, guestEnd] = pair()
      onPeer!(hostEnd)
      guestEnd.sendControl(JSON.stringify({ t: 'hello', id }))
    }
    expect(players.map((p) => p.id)).toEqual(['local', 'local-2', 'friend', 'friend-2'])
  })

  it('takes a guest out when they say goodbye', () => {
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id: 'friend' }))
    guestEnd.close('{"t":"bye"}')
    expect(players.map((p) => p.number)).toEqual([1])
    // The host closed in turn: the guest's side ends at once, not after a wait.
    expect(hostEnd.closed).toBe(true)
  })
})

describe('the game\'s side of playing online', () => {
  afterEach(() => shutdownNet())

  it('works out the version only when going online, once', async () => {
    let asked = 0
    setNetwork({ host: async () => 'KXQRA', closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {} }, async () => (asked++, 'v1'))
    await playGame(data, async () => ({}), 1)
    expect(asked).toBe(0)
    for (let i = 0; i < 2; i++) {
      const s = net.host()
      s.next()
      await new Promise((r) => setTimeout(r, 0))
      net.close()
    }
    expect(asked).toBe(1)
  })

  it('sends a player away, never player 1', async () => {
    resetSeats()
    setNetwork({ host: async () => 'KXQRA', closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {} }, async () => 'v1')
    await playGame(data, async () => ({}), 1)
    expect(() => inPhase('update', () => net.leave(players[0]))).toThrow('player 1')
    // A player the AI handle added (no guest behind it) just leaves.
    addPlayer('ai', () => ({ buttons: [] }))
    const added = players[1]
    inPhase('update', () => net.leave(added))
    expect(players.map((p) => p.number)).toEqual([1])
    // Gone already: nothing to do.
    inPhase('update', () => net.leave(added))
  })
})

describe('a guest\'s sounds', () => {
  it('play with the picture they go with, not when it came', async () => {
    vi.useFakeTimers()
    try {
      await playGame(data, async () => ({}), 1)
      const beep = sound('beep')
      const played = vi.spyOn(beep, 'sound').mockImplementation(() => {})
      const looped = vi.spyOn(beep, 'hearLoop').mockImplementation(() => {})
      const [, guestEnd] = pair()
      const view = new Guesting(guestEnd, 2)
      const w = { ms: 0, cam: [0, 0, 0, 0] as [number, number, number, number], ground: '[]', ui: '[]', world: '{"copies":[],"removed":[]}', cells: new Map(), at: new Map(), calls: new Map() }
      const now = performance.now()
      guestEnd.onControl(JSON.stringify({ t: 'pic', u: 1, b: -1, d: diff(null, w), s: [], m: null }))
      guestEnd.onPlay(JSON.stringify({ t: 'pic', u: 2, b: 1, d: diff(w, w), s: [[2, [['beep', 1, 0, 1]]]], m: null, l: [['beep', 0.5, 0.2]] }))
      expect(played).not.toHaveBeenCalled()
      // Shown on the guest's own clock: picture 1 first, then 2, with its beep.
      expect(view.shownAt(now)!.picture.update).toBe(1)
      expect(played).not.toHaveBeenCalled()
      let shown = 1
      for (let t = now; shown < 2 && t < now + 1000; t += 1000 / 60) shown = view.shownAt(t)!.picture.update
      expect(shown).toBe(2)
      expect(played).toHaveBeenCalledTimes(1)
      expect(looped).toHaveBeenCalledWith(0.5, 0.2)
      view.leave()
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })
})

describe('the version guests must have', () => {
  it('changes with a shader: guests draw with their own copy', async () => {
    const { gameVersion } = await import('../editor/src/play/gamedata')
    const data = (source: string): GameData => ({ settings: DEFAULT_SETTINGS, shaders: [{ name: 'smoke', source }] })
    const a = await gameVersion('code', data('vec4 draw(vec2 at) { return vec4(1.0); }'))
    expect(await gameVersion('code', data('vec4 draw(vec2 at) { return vec4(1.0); }'))).toBe(a)
    expect(await gameVersion('code', data('vec4 draw(vec2 at) { return vec4(0.5); }'))).not.toBe(a)
    expect(await gameVersion('code', { settings: DEFAULT_SETTINGS })).not.toBe(a)
  })
})
