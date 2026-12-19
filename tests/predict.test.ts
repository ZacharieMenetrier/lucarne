// A guest's own actor, ahead of the host (runtime/net/predict.ts): a host and a guest played by
// hand over a slow, uneven connection that loses messages, both in this one page. The guest's
// side has no world, so the two can share it: what it steers is never in the world.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './browser'
import { playGame, updateGame, type GameData, type GameModule } from '../runtime/engine'
import { BUTTONS, bitsOf, forceInput, sampleInput, type Button, type Controls } from '../runtime/input'
import { net, sendPictures, setNetwork, shutdownNet, type Peer } from '../runtime/net/net'
import { Ahead, Ticks } from '../runtime/net/predict'
import { apply, fromWire, type Wire } from '../runtime/net/wire'
import { players, resetSeats, type Player } from '../runtime/players'
import { random } from '../runtime/random'
import { screen } from '../runtime/screen'
import { Service, use } from '../runtime/services'
import type { Script } from '../runtime/scripts'
import { wait } from '../runtime/scripts'
import { emptySound } from '../runtime/sound/sfx'
import { Sound, sound } from '../runtime/sound/sounds'
import { animation } from '../runtime/animation'
import { sprite } from '../runtime/sprites'
import { time } from '../runtime/time'
import { number } from '../runtime/values'
import { Actor, find, spawn } from '../runtime/world'

const STEP = 1000 / 60
const data: GameData = { sounds: [{ name: 'beep', sound: emptySound() }] }

class Hero extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 8 }, speed: number(2) }) {
  player: Player | null = null
  vy = 0
  jumps = 0
  walk(controls: Controls) {
    if (controls.pressed('south')) {
      this.vy = -3
      this.jumps++
      sound('beep').play()
    }
    this.vy = Math.min(3, this.vy + 0.2)
    this.move(controls.x * this.speed, controls.down('south') || this.vy < 0 ? this.vy : 0)
  }
  draw() {
    screen.rect(-4, -4, 8, 8, '#fff')
  }
}
class Crate extends Actor.with({ box: { x: -8, y: -8, width: 16, height: 16 } }) {}
const mod: GameModule = { actors: { hero: Hero, crate: Crate } }

let now = 0
let onPeer: (p: Peer) => void = () => {}
beforeEach(async () => {
  now = 0
  vi.useFakeTimers()
  vi.spyOn(Sound.prototype, 'sound').mockImplementation(() => {})
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  resetSeats()
  setNetwork({ host: async (_v, p) => ((onPeer = p), 'KXQRA'), closeRoom() {}, join: async () => { throw new Error('no') }, shutdown() {} }, async () => 'v1')
})
afterEach(() => {
  shutdownNet()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** A host with a guest's end to play by hand: what each sends takes `ms` (a function of the message), or is lost (null). */
async function connect(ms: () => number | null, m: GameModule = mod, d: GameData = data) {
  await playGame(d, async () => m, 1)
  net.host().next()
  await vi.advanceTimersByTimeAsync(0)
  const toGuest: { at: number; text: string }[] = []
  const toHost: { at: number; text: string }[] = []
  const peer: Peer = {
    sendControl: (text) => void toGuest.push({ at: now + 40, text }),
    sendPlay: (text) => {
      const d = ms()
      if (d !== null) toGuest.push({ at: now + d, text })
    },
    close() {},
    onControl() {},
    onPlay() {},
    onClose() {},
  }
  onPeer(peer)
  peer.onControl(JSON.stringify({ t: 'hello', id: 'friend' }))
  const ahead = new Ahead(2)
  const noises: string[] = []
  const have = new Map<number, Wire>()
  let latest = -1
  let n = 0
  let soundsDone = -1
  let newest: ReturnType<typeof fromWire> | null = null
  const arrived = (q: { at: number; text: string }[]) => {
    const due = q.filter((e) => e.at <= now).sort((a, b) => a.at - b.at)
    for (const e of due) q.splice(q.indexOf(e), 1)
    return due.map((e) => JSON.parse(e.text))
  }
  return {
    ahead,
    get newest() {
      return newest
    },
    /** One sixtieth of a second: the host's update, then the guest's frame a little later. `steps`: how many the guest claims (a cheat, above 1). */
    frame(held: Button[], steps = 1) {
      now += STEP / 2
      for (const m of arrived(toHost)) peer.onPlay(JSON.stringify(m))
      sampleInput()
      updateGame()
      sendPictures()
      now += STEP / 2
      for (const m of arrived(toGuest)) {
        if (m.t !== 'pic' || (m.u <= latest && m.b !== -1)) continue
        const base = m.b === -1 ? null : have.get(m.b)
        if (base === undefined) continue
        const w = apply(base, m.d)
        have.set(m.u, w)
        if (m.u <= latest) continue
        latest = m.u
        newest = fromWire(w, m.u, new Map())
        ahead.hear(w.steers ?? '', m.k, now, w.ms)
        for (const [seq, list] of m.s) {
          if (seq <= soundsDone) continue
          soundsDone = seq
          for (const [name, , , start, tick] of list) if (start && !(tick !== undefined && ahead.heard(name, tick))) noises.push(name)
        }
      }
      const due = ahead.due(now, STEP)
      ahead.run(due * steps, bitsOf(held))
      const d = ms()
      const text = JSON.stringify({ t: 'in', n: ++n, b: bitsOf(held), ack: latest, s: ahead.message })
      if (d !== null) toHost.push({ at: now + d, text })
    },
    /** The sounds the guest hears from the host: not the ones it heard at once. */
    noises,
    /** What the guest sees its actor draw. */
    get drawn() {
      return ahead.show({ picture: newest!, alpha: 1 }, newest).picture.actors[0].calls
    },
    /** Where the guest sees its actor. */
    get shown() {
      const p = ahead.show({ picture: newest!, alpha: 1 }, newest)
      const a = p.picture.actors[0]
      return { x: a.x, y: a.y, camera: p.picture.camera.x }
    },
  }
}

/** A connection of `ms` one way, give or take `jitter`, that loses some. */
function line(ms: number, jitter = 0, lost = 0) {
  let seed = 11
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  return () => (rand() < lost ? null : ms + (rand() - 0.5) * 2 * jitter)
}

describe('a guest who steers', () => {
  for (const ping of [40, 80, 150]) {
    it(`sees its actor answer at once, and ends where the host has it (${ping} ms)`, async () => {
      const c = await connect(line(ping / 2))
      const hero = spawn(Hero, { x: 0, y: 0 })
      hero.steer(players[1], hero.walk)
      for (let i = 0; i < 240; i++) c.frame([])
      // Pressed: the very frame shows it, long before the host knows.
      const x = c.shown.x
      c.frame(['right'])
      expect(c.shown.x).toBeCloseTo(x + 2, 5)
      expect(hero.x).toBe(0)
      // It never goes back on the way: the host agrees.
      for (let i = 2; i < 60; i++) {
        c.frame(['right'])
        expect(c.shown.x).toBeCloseTo(x + 2 * i, 5)
      }
      for (let i = 0; i < 60; i++) c.frame([])
      expect(c.shown.x).toBeCloseTo(hero.x, 5)
      // The host waits for no more than a few of its updates.
      expect(hero.x).toBe(2 * 59)
    })
  }

  it('moves smoothly over a connection that is uneven and loses messages', async () => {
    const c = await connect(line(40, 12, 0.05))
    const hero = spawn(Hero, { x: 0, y: 0 })
    hero.steer(players[1], hero.walk)
    for (let i = 0; i < 400; i++) c.frame([])
    let last = c.shown.x
    const moves: number[] = []
    for (let i = 0; i < 300; i++) {
      c.frame(i % 100 < 50 ? ['right'] : ['left'])
      const x = c.shown.x
      moves.push(Math.abs(x - last))
      last = x
    }
    // 2 pixels per frame; what is put right never shows as a jump.
    expect(Math.max(...moves)).toBeLessThan(4)
    expect(moves.filter((m) => Math.abs(m - 2) > 0.5).length).toBeLessThan(30)
    for (let i = 0; i < 60; i++) c.frame([])
    expect(c.shown.x).toBeCloseTo(hero.x, 1)
  })

  it('stops at the host\'s actors, and goes where the host puts it', async () => {
    const c = await connect(line(40))
    const hero = spawn(Hero, { x: 0, y: 0 })
    spawn(Crate, { x: 60, y: 0 })
    players[1].camera.follow(hero)
    hero.steer(players[1], hero.walk)
    for (let i = 0; i < 120; i++) c.frame([])
    for (let i = 0; i < 60; i++) {
      c.frame(['right'])
      expect(c.shown.x).toBeLessThanOrEqual(48)
    }
    expect([hero.x, c.shown.x]).toEqual([48, 48])
    hero.place(-200, 0)
    for (let i = 0; i < 20; i++) c.frame([])
    // (The presses on their way then moved it a few pixels more.)
    expect(hero.x).toBeLessThan(-180)
    expect(c.shown.x).toBeCloseTo(hero.x, 1)
  })

  it('jumps once for a press, with its fields as the host has them, and the sound played once', async () => {
    const c = await connect(line(30, 8, 0.1))
    const hero = spawn(Hero, { x: 0, y: 0 })
    players[1].camera.follow(hero)
    hero.steer(players[1], hero.walk)
    for (let i = 0; i < 200; i++) c.frame([])
    // A single tick each, over a connection that loses one message in ten.
    for (let k = 0; k < 10; k++) {
      c.frame(['south'])
      for (let i = 0; i < 30; i++) c.frame([])
    }
    expect(hero.jumps).toBe(10)
    expect(c.shown.y).toBeCloseTo(hero.y, 1)
  })

  it('moves its camera with it', async () => {
    const c = await connect(line(50))
    const hero = spawn(Hero, { x: 500, y: 0 })
    players[1].camera.follow(hero)
    hero.steer(players[1], hero.walk)
    for (let i = 0; i < 120; i++) c.frame([])
    for (let i = 0; i < 10; i++) {
      c.frame(['right'])
      expect(c.shown.camera).toBeCloseTo(c.shown.x - screen.width / 2, 5)
    }
    expect(c.shown.x).toBeGreaterThan(hero.x)
  })
})

describe('a guest whose actor attacks', () => {
  class Fighter extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 8 } }) {
    body = animation(sprite('idle'))
    facing = sprite('idle', 0)
    player: Player | null = null
    target: Actor | null = null
    swing = 0
    last = -Infinity
    hits = 0
    act(controls: Controls) {
      if (controls.pressed('west')) {
        this.swing = 12
        sound('beep').play(this)
      } else if (this.swing > 0) this.swing--
      this.body.flipX = controls.x < 0
      this.body.play(sprite(controls.x ? 'run' : 'idle'))
      this.last = Math.max(this.last, this.swing)
    }
    draw() {
      screen.sprite(this.body.sprite)
      if (this.swing > 0) screen.rect(4, -2, this.swing, 2, '#fff')
      if (this.player === screen.viewer) screen.panel(sprite('idle'), time.ticks, -10, 8, 8)
    }
  }
  const art = (name: string, frames: number) => ({ name, frameWidth: 8, frameHeight: 8, durations: Array(frames).fill(100), sheet: {} as CanvasImageSource })
  const sprites = [art('idle', 1), art('run', 4)]
  const here = vi.fn<(...a: unknown[]) => void>()
  beforeEach(() => {
    here.mockReset()
    vi.spyOn(Sound.prototype, 'sound').mockImplementation(function (this: Sound, ...a) { here(this.name, ...a) })
  })
  const begin = async (Type: typeof Fighter, ms = line(60)) => {
    const c = await connect(ms, { actors: { fighter: Type } }, { ...data, sprites })
    const f = spawn(Type, { x: 0, y: 0 })
    f.player = players[1]
    players[1].camera.follow(f)
    f.steer(players[1], f.act)
    for (let i = 0; i < 150; i++) c.frame([])
    return { c, f }
  }

  it('sees the swing and hears it at the press, as the host draws it later', async () => {
    const { c, f } = await begin(Fighter)
    expect(c.drawn.map((d) => d.op)).toEqual(['sprite', 'panel'])
    c.frame(['west'])
    expect(c.drawn.map((d) => d.op)).toEqual(['sprite', 'rect', 'panel'])
    expect(here.mock.calls).toEqual([['beep', 1, 0]])
    expect(f.swing).toBe(0)
    const mine: string[] = []
    for (let i = 0; i < 40; i++) {
      mine.push(JSON.stringify(c.drawn.slice(1, -1)))
      c.frame([])
    }
    // All of it once: 12, 11, 10…, as the host had it, then nothing.
    expect(mine.map((t) => JSON.parse(t)[0]?.width ?? JSON.parse(t)[0]?.w ?? 0).slice(0, 13)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0])
    expect(here).toHaveBeenCalledTimes(1)
    expect(c.noises).toEqual([])
    expect(f.last).toBe(12)
  })

  it('turns and runs at the press, on the frame the host shows for that update', async () => {
    const { c, f } = await begin(Fighter)
    const shown = () => c.drawn[0] as unknown as { frame: number; flip: boolean; art: { name: string } }
    const frames: number[] = []
    for (let i = 0; i < 60; i++) {
      c.frame(['left'])
      frames.push(shown().frame)
    }
    expect(shown().flip).toBe(true)
    // Six updates a frame, from the first, never back.
    expect([0, 7, 13, 19, 25].map((i) => frames[i])).toEqual([0, 1, 2, 3, 0])
    for (let i = 1; i < 60; i++) expect([0, 1]).toContain((frames[i] - frames[i - 1] + 4) % 4)
    expect(f.body.sprite.name).toBe('run')
  })

  it('hears every press once over a connection that is uneven and loses messages', async () => {
    const { c } = await begin(Fighter, line(50, 15, 0.05))
    for (let k = 0; k < 20; k++) {
      c.frame(['west'])
      for (let i = 0; i < 25; i++) c.frame([])
    }
    expect(here).toHaveBeenCalledTimes(20)
    expect(c.noises).toEqual([])
  })

  it('is drawn as the host draws it when its draw() needs the host\'s world, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const [read, why] of [[() => find(Fighter), 'find()'], [(f: Fighter) => f.target, 'this.target']] as const) {
      warn.mockClear()
      class Watcher extends Fighter {
        override draw() {
          read(this)
          super.draw()
        }
      }
      const { c, f } = await begin(Watcher)
      f.target = f
      for (let i = 0; i < 20; i++) c.frame([])
      c.frame(['west'])
      expect(c.drawn.map((d) => d.op)).toEqual(['sprite', 'panel'])
      for (let i = 0; i < 10; i++) c.frame([])
      expect(c.drawn.map((d) => d.op)).toEqual(['sprite', 'rect', 'panel'])
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain(why)
      shutdownNet()
      resetSeats()
    }
  })
})

describe('a guest who cheats', () => {
  it('moves no faster by sending more steps', async () => {
    const c = await connect(line(20))
    const hero = spawn(Hero, { x: 0, y: 0 })
    hero.steer(players[1], hero.walk)
    for (let i = 0; i < 60; i++) c.frame([])
    const x = hero.x
    for (let i = 0; i < 120; i++) {
      const before = hero.x
      c.frame(['right'], 5)
      // One step of 2 pixels per update, whatever it claims.
      expect(hero.x - before).toBeLessThanOrEqual(2)
    }
    expect(hero.x - x).toBeLessThanOrEqual(240)
  })

  it('changes nothing by saying where it is, or what its fields are', async () => {
    const c = await connect(line(20))
    const hero = spawn(Hero, { x: 0, y: 0 })
    hero.steer(players[1], hero.walk)
    for (let i = 0; i < 60; i++) c.frame([])
    // Its own copy hacked: what it shows is put right by the host's next answers.
    const mine = (c.ahead as unknown as { actor: Hero }).actor
    expect(mine).not.toBe(hero)
    mine.speed = 50
    mine.x = 900
    for (let i = 0; i < 30; i++) c.frame([])
    expect([hero.x, hero.speed]).toEqual([0, 2])
    expect(c.shown.x).toBeCloseTo(0, 1)
  })

  it('sends nonsense, and the host takes one step per update all the same', () => {
    const t = new Ticks()
    for (const k of [null, 'x', [], [1], [NaN, 1], [-1, 2], [1.5, 2], [2, {}], Array(50).fill(1)]) t.hear(k)
    expect(t.take(false)).toBe(undefined)
    t.hear([1, 1])
    expect([t.take(false), t.said]).toEqual([1, [1, 1, 0]])
    // Far ahead: on from there, not through all of them. Bits of no button are left out.
    t.hear([1e9, 0xffffff])
    expect([t.take(false), t.said]).toEqual([0xfff, [1e9, 0xfff, 0]])
    // Back in time: nothing.
    t.hear([5, 2])
    expect(t.take(false)).toBe(0xfff)
    // Gone quiet: nothing is held.
    expect(t.take(true)).toBe(0)
  })
})

describe('steer()', () => {
  it('runs its method every update, waits while frozen, and one at a time per player', async () => {
    await playGame(data, async () => mod, 1)
    const a = spawn(Hero, { x: 0, y: 0 })
    const b = spawn(Hero, { x: 0, y: 100 })
    const go = (n = 1) => {
      for (let i = 0; i < n; i++) {
        sampleInput()
        updateGame()
      }
    }
    forceInput({ buttons: ['right'] })
    const script = a.steer(players[0], a.walk)
    expect(a.x).toBe(0)
    go(3)
    expect(a.x).toBe(6)
    a.frozen = true
    go(3)
    expect(a.x).toBe(6)
    a.frozen = false
    b.steer(players[0], b.walk)
    go(2)
    expect([a.x, b.x, script.done]).toEqual([6, 4, true])
    b.remove()
    expect(players[0].steers).toBe(null)
    forceInput(null)
  })

  it('holds what the game\'s own touch controls hold', async () => {
    class Game extends Service {
      create() {
        this.start(this.touch())
      }
      *touch(): Script {
        for (;;) {
          players[0].input.hold('right')
          yield wait()
        }
      }
    }
    await playGame(data, async () => ({ ...mod, services: { game: Game } }), 1)
    const a = spawn(Hero)
    a.steer(players[0], a.walk)
    for (let i = 0; i < 3; i++) {
      sampleInput()
      updateGame()
    }
    expect(a.x).toBe(6)
  })

  it('refuses what a guest\'s machine does not have, and what is no method', async () => {
    class Game extends Service {}
    const reads: Record<string, (h: Actor) => unknown> = {
      'find()': () => find(Hero),
      'use()': () => use(Game),
      'random()': () => random(),
      time: () => time.ticks,
      'touching()': (h) => h.touching(Hero),
      'spawn()': () => spawn(Hero),
    }
    for (const [name, read] of Object.entries(reads)) {
      class Bad extends Actor {
        walk() {
          read(this)
        }
      }
      await playGame(data, async () => ({ actors: { bad: Bad, hero: Hero }, services: { game: Game } }), 1)
      const a = spawn(Bad)
      a.steer(players[0], a.walk)
      expect(() => updateGame()).toThrow(`${name} in the method given to steer()`)
    }
    await playGame(data, async () => mod, 1)
    const a = spawn(Hero)
    expect(() => a.steer(players[0], () => {})).toThrow('one of its methods')
    expect(() => a.steer(null as never, a.walk)).toThrow('is a player')
  })
})

describe('a quick press', () => {
  it('counts even when its message is lost', async () => {
    await connect(line(0))
    let peer: Peer | null = null
    // Another guest, its messages written by hand.
    const end: Peer = { sendControl() {}, sendPlay() {}, close() {}, onControl() {}, onPlay() {}, onClose() {} }
    peer = end
    onPeer(peer)
    peer.onControl(JSON.stringify({ t: 'hello', id: 'other' }))
    const south = 1 << BUTTONS.indexOf('south')
    const say = (n: number, b: number, h: unknown) => peer!.onPlay(JSON.stringify({ t: 'in', n, b, ack: -1, h }))
    say(1, 0, [])
    sampleInput()
    // Message 2 (the press) never came; 3 says it.
    say(3, 0, [south, 0])
    sampleInput()
    expect(players[2].input.pressed('south')).toBe(true)
    // Said again, it is not a second press.
    say(4, 0, [0, south, 0])
    sampleInput()
    sampleInput()
    expect(players[2].input.down('south')).toBe(false)
    say(5, 0, 'nonsense')
    say(7, 0, [{}, null, 'x'])
    sampleInput()
    expect(players[2].input.down('south')).toBe(false)
  })
})
