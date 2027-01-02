// Playing online at the size of a full game: 8 players in one busy place (400 actors walking
// on everyone's screen, each player moving and shooting), what the server spends on its
// players' snapshots each update, and what a player's machine spends to show one frame.
// `npm run bench`. Each machine is a copy of the engine, on a clock of the bench's own
// (tests/online.ts), so time is read from the process, not from that clock.

import '../browser'
import { describe, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../runtime/game'
import type { GameData } from '../../runtime/engine'
import { pack } from '../../runtime/net/packed'
import { Sim, host, join, real as ms, type Game, type Guest } from '../online'

const STEP = 1000 / 60
const data: GameData = { settings: { ...DEFAULT_SETTINGS, columns: 20, rows: 11, tileSize: 16 }, sprites: [{ name: 'body', frameWidth: 8, frameHeight: 8, durations: [100, 100], sheet: {} as CanvasImageSource }] }

const busy: Game = (lu) => {
  const { Actor, Service, spawn, joined, screen, number, sprite, animation, wait, random } = lu
  class Bullet extends Actor.with({ vx: number(0) }) {
    life = 0
    create() {
      this.start(this.fly())
    }
    *fly(): import('../../runtime/index').Script {
      while (++this.life < 30) {
        this.move(this.vx, 0)
        yield wait()
      }
      this.remove()
    }
    draw() {
      screen.rect(-1, -1, 2, 2, '#ffffff')
    }
  }
  class Monster extends Actor.with({ box: { x: -3, y: -3, width: 6, height: 6 } }) {
    hp = 3
    mood = 'calm'
    body = animation(sprite('body'))
    way = 1
    create() {
      this.start(this.walk())
    }
    *walk(): import('../../runtime/index').Script {
      for (let i = 0; ; i++) {
        if (i % 40 === 0) this.way = random() < 0.5 ? -1 : 1
        this.x += this.way * 0.5
        yield wait()
      }
    }
    draw() {
      screen.sprite(this.body.sprite)
    }
  }
  class Hero extends Actor {
    hp = 3
    reload = 0
    body = animation(sprite('body'))
    create() {
      this.start(this.play())
    }
    *play(): import('../../runtime/index').Script {
      for (;;) {
        const input = this.player!.input
        this.move(input.x * 2, input.y * 2)
        if (this.reload > 0) this.reload--
        else if (input.down('south')) {
          this.reload = 6
          spawn(Bullet, { x: this.x, y: this.y, vx: 4 })
        }
        yield wait()
      }
    }
    draw() {
      screen.sprite(this.body.sprite)
    }
  }
  class World extends Service {
    scores = new Map<number, number>()
    create() {
      for (let i = 0; i < 400; i++) spawn(Monster, { x: 20 + (i % 25) * 11, y: 20 + Math.floor(i / 25) * 9 })
      this.start(this.welcome())
    }
    *welcome(): import('../../runtime/index').Script {
      for (;;) {
        const p = yield* joined()
        spawn(Hero, { x: 40 + p.number * 20, y: 90, player: p })
        this.scores.set(p.number, 0)
      }
    }
    ui() {
      screen.rect(0, 0, 10, 1, '#ffffff')
    }
  }
  return { actors: { hero: Hero, bullet: Bullet, monster: Monster }, services: { game: World } }
}

const median = (times: number[]) => [...times].sort((a, b) => a - b)[times.length >> 1]
const say = (name: string, times: number[], budget: number) => {
  const m = median(times)
  console.log(`${`online: ${name}`.padEnd(72)} ${m.toFixed(2).padStart(9)} ms  (slowest ${Math.max(...times).toFixed(2)} ms)${m > budget ? `  OVER ${budget} ms` : ''}`)
}

describe('online', () => {
  it('8 players, 400 actors walking on every screen', async () => {
    const sim = new Sim()
    const server = await host(sim, busy, data)
    const guests: Guest[] = []
    for (let i = 0; i < 7; i++) guests.push(await join(sim, server, busy, data, { latency: 40 + i * 15, jitter: 20, loss: 0.02 }, 2 + i * 2))
    const moves = [['right', 'south'], ['down', 'south'], ['left', 'south'], ['up', 'south']] as const
    const hold = (i: number) => {
      for (const [n, g] of guests.entries()) g.hold(...moves[(Math.floor(i / 20) + n) % 4])
      server.hold(...moves[Math.floor(i / 20) % 4])
    }
    for (let i = 0; i < 120; i++) {
      hold(i)
      sim.run(STEP)
    }
    // What the server spends on its seven guests' snapshots, each update.
    const sending: number[] = []
    server.ran.sending = sending
    // What one guest spends on a frame: its own update (buttons read, the guess played again) and the copy shown.
    const g = guests[3]
    const frames: number[] = []
    const advance = g.view.advance.bind(g.view)
    const show = g.view.show.bind(g.view)
    let began = 0
    g.view.advance = (now, period) => {
      began = ms()
      return advance(now, period)
    }
    g.view.show = (now, period) => {
      const alpha = show(now, period)
      frames.push(ms() - began)
      return alpha
    }
    const bytes = g.serverLine.bytes
    const sent = g.serverLine.sent
    // As the connection sends them (net/webrtc.ts): large ones deflated.
    const packets: string[] = []
    const sendPlay = g.serverLine.sendPlay
    g.serverLine.sendPlay = (text) => {
      packets.push(text)
      sendPlay(text)
    }
    for (let i = 120; i < 420; i++) {
      hold(i)
      sim.run(STEP)
    }
    let packed = 0
    for (const text of packets) {
      const sent = await pack(text)
      packed += typeof sent === 'string' ? sent.length : sent.byteLength
    }
    say('the server, snapshots for 7 guests, per update', sending, 4)
    say('a guest, one frame (its update, its own actors, the copy)', frames, 4)
    console.log(`${'online: sent to one guest, per update'.padEnd(72)} ${((g.serverLine.bytes - bytes) / (g.serverLine.sent - sent)).toFixed(0).padStart(9)} bytes  (${(packed / packets.length).toFixed(0)} on the wire, deflated)`)
    for (const x of guests) x.leave()
    server.stop()
    vi.restoreAllMocks()
  }, 120_000)
})
