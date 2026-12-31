// Playing online: the meeting point, what goes over the network, and the host's side of a
// session (a guest is played by hand here; two browsers are tried in the editor itself).

import { DEFAULT_SETTINGS } from '../runtime/game'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BODY_LIMIT, Meeting } from '../server/meet.mjs'
import handler, { Rooms, STUN } from '../server/worker.mjs'
import { playGame, type GameData } from '../runtime/engine'
import { inPhase } from '../runtime/phase'
import { net, setNetwork, setWatcher, shutdownNet, type Peer } from '../runtime/net/net'
import { addPlayer, players, resetSeats } from '../runtime/players'
import { Service } from '../runtime/services'
import { type Script, type ScriptHandle } from '../runtime/scripts'
import { emptySound } from '../runtime/sound/sfx'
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

describe('servers at the meeting point', () => {
  const KEY = 'a1'.repeat(16)

  it('gives a server the same 12-letter code every time, and to nobody without its key', async () => {
    const m = new Meeting()
    const { code, key } = await m.handle('host', { version: 'v1', key: KEY })
    expect(code).toMatch(/^[A-HJ-NP-Z]{12}$/)
    expect(key).toBe(KEY)
    // Asked again while the room is there (the game started again, changed): the same room, for the new version.
    await m.handle('close', { code, key })
    expect(await m.handle('host', { version: 'v2', key: KEY })).toMatchObject({ code })
    await expect(m.handle('join', { code, version: 'v2' })).resolves.toMatchObject({ guest: expect.any(String) })
    await expect(m.handle('join', { code, version: 'v1' })).rejects.toMatchObject({ status: 409 })
    // Another meeting point (this one restarted) works out the same code from the key alone.
    expect(await new Meeting().handle('host', { version: 'v1', key: KEY })).toMatchObject({ code })
    // The server is down: its code is not for the taking, with another key or with none.
    await m.handle('end', { code, key })
    const other = await m.handle('host', { version: 'v1', code, key: 'b2'.repeat(16) })
    expect(other.code).not.toBe(code)
    expect(other.code).toMatch(/^[A-HJ-NP-Z]{12}$/)
    expect((await m.handle('host', { version: 'v1', code })).code).toMatch(/^[A-HJ-NP-Z]{5}$/)
    await expect(m.handle('join', { code, version: 'v1' })).rejects.toMatchObject({ status: 404 })
    // Back up: the room the players' games know.
    expect(await m.handle('host', { version: 'v1', code, key: KEY })).toMatchObject({ code })
  })

  it('lists the servers of one version of a game, the fullest first, and never a room a player opened', async () => {
    let now = 0
    const m = new Meeting({ now: () => now })
    const a = await m.handle('host', { version: 'v1', key: KEY })
    const b = await m.handle('host', { version: 'v1', key: 'b2'.repeat(16) })
    const c = await m.handle('host', { version: 'v2', key: 'c3'.repeat(16) })
    await m.handle('host', { version: 'v1' })
    expect(await m.handle('list', { version: 'v1' })).toEqual([a.code, b.code].sort().map((code) => ({ code, players: 0 })))
    // A server says how many play there each time it reads its messages; nobody else does.
    await m.handle('send', { code: b.code, from: (await m.handle('join', { code: b.code, version: 'v1' })).guest, to: 'host', data: 1 })
    await m.handle('inbox', { code: b.code, who: 'host', key: b.key, players: 3 })
    await expect(m.handle('inbox', { code: a.code, who: 'host', key: 'nope', players: 7 })).rejects.toMatchObject({ status: 403 })
    expect(await m.handle('list', { version: 'v1' })).toEqual([{ code: b.code, players: 3 }, { code: a.code, players: 0 }])
    expect(await m.handle('list', { version: 'v2' })).toEqual([{ code: c.code, players: 0 }])
    expect(await m.handle('list', { version: 'v3' })).toEqual([])
    // Closed to newcomers, or gone with its host: no longer listed.
    await m.handle('close', { code: b.code, key: b.key })
    expect(await m.handle('list', { version: 'v1' })).toEqual([{ code: a.code, players: 0 }])
    now += 120000
    expect(await m.handle('list', { version: 'v1' })).toEqual([])
    await expect(m.handle('list', {})).rejects.toMatchObject({ status: 400 })
  })

  it('tells a game its servers, and a server keeps its code when the meeting point forgot it', async () => {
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
      let playing = 2
      const web = new WebNetwork('/meet')
      const code = await web.host('v1', () => {}, () => lost++, { key: KEY, players: () => playing })
      await vi.advanceTimersByTimeAsync(0)
      const guest = new WebNetwork('/meet')
      expect(await guest.servers('v1')).toEqual([{ code, players: 2 }])
      expect(await guest.servers('v2')).toEqual([])
      // The meeting point forgets the room: the server opens it again, the same, and says who plays.
      playing = 5
      ;(meeting as unknown as { rooms: Map<string, unknown> }).rooms.delete(code)
      expect(await guest.servers('v1')).toEqual([])
      await vi.advanceTimersByTimeAsync(21000)
      expect(lost).toBe(0)
      await vi.advanceTimersByTimeAsync(21000)
      expect(await guest.servers('v1')).toEqual([{ code, players: 5 }])
      web.shutdown()
    } finally {
      fetch.mockRestore()
      vi.useRealTimers()
    }
  })

  it('gives a script the servers, or why they could not be asked for', async () => {
    const network = { host: async () => 'X', closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {}, servers: vi.fn(async (_version: string) => [{ code: 'ABCDEFGHJKLM', players: 4 }]) }
    setNetwork(network, async () => 'v7')
    try {
      await playGame(data, async () => ({}), 1)
      const s = net.servers()
      const waiting = s.next().value as unknown as { ready(): boolean }
      await vi.waitFor(() => expect(waiting.ready()).toBe(true))
      expect(s.next()).toEqual({ done: true, value: [{ code: 'ABCDEFGHJKLM', players: 4 }] })
      expect(network.servers).toHaveBeenCalledWith('v7')
      network.servers.mockRejectedValueOnce(new Error('The meeting point could not be reached'))
      const again = net.servers()
      const second = again.next().value as unknown as { ready(): boolean }
      await vi.waitFor(() => expect(second.ready()).toBe(true))
      expect(() => again.next()).toThrow('could not be reached')
    } finally {
      shutdownNet()
    }
  })
})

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

  it('forgets a join once it is over: a room open for days takes new players all along', async () => {
    let now = 0
    const m = new Meeting({ now: () => now })
    const { code, key } = await m.handle('host', { version: 'v1' })
    const first = (await m.handle('join', { code, version: 'v1' }, 'a')).guest
    for (let i = 0; i < 63; i++) await m.handle('join', { code, version: 'v1' }, `c${i}`)
    await expect(m.handle('join', { code, version: 'v1' }, 'late')).rejects.toMatchObject({ status: 429 })
    // The host keeps reading, so the room lives; a minute later those joins are over.
    now += 50000
    await m.handle('send', { code, from: first, to: 'host', data: {} })
    await m.handle('inbox', { code, who: 'host', key })
    now += 20000
    expect((await m.handle('join', { code, version: 'v1' }, 'late')).guest).toMatch(/^[0-9a-f]{32}$/)
    await expect(m.handle('send', { code, from: first, to: 'host', data: {} })).rejects.toMatchObject({ status: 403 })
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

describe('opening a room', () => {
  afterEach(() => shutdownNet())

  it('gives nothing to a game that stopped while the room was opening', async () => {
    let answer: (code: string) => void = () => {}
    setNetwork({ host: () => new Promise((r) => (answer = r)), closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {}, servers: async () => [] }, async () => 'v1')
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
    setNetwork({ host: async () => 'X', closeRoom() {}, join: () => new Promise((r) => (connected = r)), shutdown() {}, servers: async () => [] }, async () => 'v1')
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
    setNetwork({ host: async () => 'X', closeRoom() {}, join: () => new Promise((r) => (connected = r)), shutdown() {}, servers: async () => [] }, async () => 'v1')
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
    setNetwork({ host: async () => 'X', closeRoom() {}, join: () => new Promise((r) => (connected = r)), shutdown() {}, servers: async () => [] }, async () => 'v1')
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
  const shownX = (o: Playout<Picture>, now: number) => {
    const s = o.at(now)!
    return s.picture.camera.fx + (s.picture.camera.x - s.picture.camera.fx) * s.alpha
  }

  it('shows pictures that arrive unevenly at a steady pace, never backwards', () => {
    let seed = 7
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const o = new Playout<Picture>()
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

  for (const display of ['a 60 Hz display', 'a display of another rate'] as const) {
    it(`keeps the pace across pictures that never came, on ${display}: no stop, no leap`, () => {
      let seed = 11
      const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
      const o = new Playout<Picture>()
      // Each picture takes 30 ms, give or take 3; one in eight is lost, never two in a row.
      const arrivals: [number, number][] = []
      for (let u = 1; u <= 600; u++) if (u % 8 !== 5) arrivals.push([u, u * STEP + 30 + (rand() - 0.5) * 6])
      arrivals.sort((a, b) => a[1] - b[1])
      const period = display === 'a 60 Hz display' ? STEP : undefined
      const step = period ?? 1000 / 144
      // What a guest shows: from where the picture shown before had the camera, to this one's place.
      const moves: number[] = []
      let last: number | null = null
      let showing = -1
      let from = 0
      let next = 0
      for (let frame = 0; frame * step < 600 * STEP; frame++) {
        const now = 3 + frame * step
        while (next < arrivals.length && arrivals[next][1] <= now) {
          o.add(arrivals[next][0], pic(arrivals[next][0]), arrivals[next][1])
          next++
        }
        if (!next) continue
        const s = o.at(now, period)!
        if (s.picture.update !== showing) {
          from = showing === -1 ? s.picture.camera.x - 1 : showing
          showing = s.picture.update
        }
        const x = from + (s.picture.camera.x - from) * s.alpha
        if (last !== null) moves.push((x - last) / (step / STEP))
        last = x
      }
      const settled = moves.slice(120, -60)
      // One update of motion per update of time, give or take: a lost picture shows as nothing.
      expect(Math.min(...settled)).toBeGreaterThan(0.4)
      expect(Math.max(...settled)).toBeLessThan(1.6)
    })
  }

  it('shows each picture whole on a 60 Hz display, one per frame, as soon as it is due, whatever the frames\' phase', () => {
    let seed = 3
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const averages: number[] = []
    for (const whole of [true, false]) {
      const ages: number[] = []
      for (let phase = 0; phase < STEP; phase += 1) {
        const o = new Playout<Picture>()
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
    const o = new Playout<Picture>()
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
    const late = new Playout<Picture>()
    for (let n = 1; n <= 300; n++) {
      late.add(n, pic(n), n * STEP + 20 + (n % 5 ? 0 : 30))
      late.at(n * STEP + 20, STEP)
    }
    expect(late.behind).toBeGreaterThan(30)
  })

  it('holds two seconds of pictures at most while nothing shows them (a hidden page)', () => {
    const o = new Playout<Picture>()
    for (let u = 1; u <= 3000; u++) o.add(u, pic(u), u * STEP + 30)
    expect((o as unknown as { pictures: Map<number, Picture> }).pictures.size).toBeLessThanOrEqual(122)
    expect(o.at(3000 * STEP + 60)!.picture.update).toBeGreaterThan(2990)
  })

  it('starts over after a pause of the host', () => {
    const o = new Playout<Picture>()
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

describe('keeping in touch with guests', () => {
  let now = 0
  let onPeer: ((p: Peer) => void) | null = null
  beforeEach(async () => {
    vi.useFakeTimers()
    now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    resetSeats()
    setNetwork({ host: async (_v, p) => ((onPeer = p), 'KXQRA'), closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {}, servers: async () => [] }, async () => 'v1')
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
    setNetwork({ host: async () => 'KXQRA', closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {}, servers: async () => [] }, async () => (asked++, 'v1'))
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
    setNetwork({ host: async () => 'KXQRA', closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {}, servers: async () => [] }, async () => 'v1')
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
