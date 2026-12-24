// Rumbles: what a game asks for, who feels it, and what reaches a gamepad, here or online.

import { DEFAULT_SETTINGS } from '../runtime/game'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeCanvas } from './browser'
import { playGame, updateGame, type GameData } from '../runtime/engine'
import { input, sampleInput, type Held } from '../runtime/input'
import { Guesting, sendPictures, setNetwork, setWatcher, shutdownNet, net, type Network, type Peer } from '../runtime/net/net'
import { diff } from '../runtime/net/wire'
import { inPhase } from '../runtime/phase'
import { addPlayer, players, resetSeats } from '../runtime/players'
import { feelLocal, feltBy, feltLog, stopRumble } from '../runtime/rumble'
import { Runner } from '../runtime/runner'
import { quietSounds } from '../runtime/sound/sounds'

const data: GameData = { settings: { ...DEFAULT_SETTINGS, columns: 10, rows: 10, tileSize: 16 } }
const nav = navigator as { getGamepads?: () => unknown[] }
/** What the pad was told: [milliseconds, strength], or 'still'. */
let told: ([number, number] | 'still')[] = []
let pressed: number[] = []

const plug = (motors = true) => {
  const vibrationActuator = {
    playEffect: async (_: string, e: { duration: number; strongMagnitude: number; weakMagnitude: number }) => {
      expect(e.strongMagnitude).toBe(e.weakMagnitude)
      told.push([e.duration, e.strongMagnitude])
    },
    reset: async () => void told.push('still'),
  }
  nav.getGamepads = () => [{
    id: 'Xbox', index: 0, axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
    ...(motors ? { vibrationActuator } : {}),
  }]
}
/** An update as the runner does it, in which the game does `fn`. */
const step = (fn?: () => void) => {
  sampleInput()
  if (fn) inPhase('update', fn)
  updateGame()
  feelLocal()
}
/** A button pressed on the pad: it is in hand. */
const take = () => {
  pressed = [0]
  step()
  pressed = []
}

beforeEach(async () => {
  resetSeats()
  told = []
  pressed = []
  plug()
  await playGame(data, async () => ({}), 1)
})
afterEach(() => {
  delete nav.getGamepads
})

describe('input.rumble()', () => {
  it('shakes the gamepad in hand once, both motors, for its time', () => {
    take()
    step(() => input.rumble(0.8, 12))
    step()
    expect(told).toEqual([[200, 0.8]])
  })

  it('is never cut short by a weaker one, but by one as strong or stronger', () => {
    take()
    step(() => input.rumble(0.5, 10))
    step(() => input.rumble(0.2, 60))
    step(() => input.rumble(0.5, 6))
    // Two in one update: the strongest.
    step(() => { input.rumble(1, 3); input.rumble(0.6, 30) })
    for (let i = 0; i < 3; i++) step()
    step(() => input.rumble(0.1, 6))
    expect(told.map((t) => t[1])).toEqual([0.5, 0.5, 1, 0.1])
  })

  it('does nothing with another device in hand, or on a pad that cannot', () => {
    take()
    plug(false)
    step(() => input.rumble(1, 5))
    stopRumble()
    plug()
    const two = addPlayer('a', (): Held => ({ buttons: [], device: 'keyboard' }))
    step(() => two.input.rumble(1, 5))
    expect(feltBy(two)).toBe(null)
    expect(told).toEqual([])
  })

  it('refuses what is no strength, no time, and any place that only draws', () => {
    expect(() => inPhase('update', () => input.rumble(2, 5))).toThrow('from 0 (nothing) to 1')
    expect(() => inPhase('update', () => input.rumble(NaN, 5))).toThrow('from 0 (nothing) to 1')
    expect(() => inPhase('update', () => input.rumble(1, 0))).toThrow('from 1 to 300')
    expect(() => inPhase('update', () => input.rumble(1, 2.5))).toThrow('from 1 to 300')
    expect(() => inPhase('draw', () => input.rumble(1, 5))).toThrow('input.rumble() during draw')
  })

  it('is listed, not felt, while a script drives the game', () => {
    take()
    quietSounds(true)
    step(() => input.rumble(0.8, 12))
    quietSounds(false)
    expect(told).toEqual([])
    expect([feltLog(1), feltLog(1)]).toEqual([[{ strength: 0.8, updates: 12 }], []])
  })

  it('stops with the game', () => {
    take()
    const runner = new Runner(fakeCanvas(160, 160).canvas, () => {}, async () => {}, 1, { width: 160, height: 160 })
    runner.pause()
    expect(told).toEqual(['still'])
    runner.stop()
    expect(told).toEqual(['still', 'still'])
  })
})

/** Two ends of a connection: what one sends, the other's list keeps. */
function pair() {
  const end = () => ({ sent: [] as string[], onPlay: (_: string) => {}, onControl: (_: string) => {}, onClose: () => {} })
  const a = end(), b = end()
  const peer = (me: typeof a, other: typeof a) => Object.assign(me, {
    sendPlay: (t: string) => { me.sent.push(t); other.onPlay(t) },
    sendControl: (t: string) => { me.sent.push(t); other.onControl(t) },
    close: () => {},
  }) as unknown as Peer & typeof a
  return [peer(a, b), peer(b, a)] as const
}

describe('online', () => {
  afterEach(() => shutdownNet())

  it('goes to the guest who feels it, until they have it', async () => {
    let onPeer: ((p: Peer) => void) | null = null
    setNetwork({ host: async (_: string, peer: (p: Peer) => void) => { onPeer = peer; return 'KXQRA' }, closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {} } as unknown as Network, async () => 'v1')
    net.host().next()
    await new Promise((r) => setTimeout(r, 0))
    const [hostEnd, guestEnd] = pair()
    onPeer!(hostEnd)
    guestEnd.sendControl(JSON.stringify({ t: 'hello', id: 'friend' }))
    // Their device is an Xbox pad: said with their buttons.
    const says = (n: number, ack: number) => hostEnd.onPlay(JSON.stringify({ t: 'in', n, b: 0, d: 1, k: 'ZXASQW', ack }))
    says(1, -1)
    const send = (fn?: () => void) => { step(fn); sendPictures(); return JSON.parse(hostEnd.sent.at(-1)!) }
    const first = send(() => players[1].input.rumble(0.5, 10))
    expect(players[1].input.device).toBe('xbox')
    expect(first.r).toEqual([[first.u, 0.5, 10]])
    expect(send().r).toEqual(first.r)
    says(2, first.u)
    expect(send().r).toBeUndefined()
    // Not player 1's.
    expect(told).toEqual([])
  })

  it('is felt by the guest with its picture, once', () => {
    take()
    const [hostEnd, guestEnd] = pair()
    const view = new Guesting(guestEnd, 2)
    const pic = { ms: 0, cam: [0, 0, 0, 0] as [number, number, number, number], ground: '[]', ui: '[]', world: '{"copies":[],"removed":[]}', cells: new Map(), at: new Map(), calls: new Map() }
    hostEnd.sendControl(JSON.stringify({ t: 'pic', u: 1, b: -1, d: diff(null, pic), s: [], m: null, r: [[1, 0.5, 6]] }))
    expect(told).toEqual([])
    const now = performance.now()
    view.shownAt(now + 100, 1000 / 60)
    view.shownAt(now + 120, 1000 / 60)
    expect(told).toEqual([[100, 0.5]])
    view.leave()
    expect(told.at(-1)).toBe('still')
    setWatcher(null)
  })
})
