// The game the online tests play (online.test.ts, online.long.test.ts), and the stage they
// play it on: a server, the guests that join it, and what ends them after each test.

import { vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../runtime/game'
import type { GameData } from '../runtime/engine'
import { emptySound } from '../runtime/sound/sfx'
import { Sim, host, join, type Game, type Guest, type Host, type Line } from './online'

export const STEP = 1000 / 60
const beep = () => {
  const s = emptySound()
  s.instruments = [{ instrument: 'soft', pitch: [12] }]
  return s
}
export const data: GameData = {
  settings: { ...DEFAULT_SETTINGS, columns: 20, rows: 10, tileSize: 16 },
  sprites: [{ name: 'hero', frameWidth: 8, frameHeight: 8, durations: [100, 100], sheet: {} as CanvasImageSource }],
  sounds: [{ name: 'beep', sound: beep() }],
  texts: { languages: ['en', 'sv'], sections: [], texts: {}, about: {} },
}

/** A small arena: each player has a hero that walks and shoots, and a monster walks by a script. */
export const arena: Game = (lu) => {
  const { Actor, Service, game, spawn, joined, left, screen, number, sound, sprite, animation, wait, random, find, ask } = lu
  type Script<R = void> = import('../runtime/index').Script<R>
  class Bullet extends Actor.with({ vx: number(0) }) {
    life = 0
    create() {
      this.start(this.fly())
    }
    *fly(): Script {
      for (;;) {
        this.move(this.vx, 0)
        for (const m of this.touching(Monster)) {
          // The monster is the server's: it is asked, and deals with it there.
          ask(m).hit(3)
          this.remove()
          return
        }
        if (++this.life >= 20) return this.remove()
        yield wait()
      }
    }
    draw() {
      screen.rect(-1, -1, 2, 2, '#ffffff')
    }
  }
  class Monster extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 8 }, pace: number(0) }) {
    hits = 0
    create() {
      this.start(this.walk())
    }
    *walk(): Script {
      for (;;) {
        this.x += this.pace
        yield wait()
      }
    }
    /** A hit pushes it a little. Returns how many it took. */
    hit(push: number): number {
      this.hits++
      this.y += push
      return this.hits
    }
    draw() {
      screen.rect(-4, -4, 8, 8, '#00ff00')
    }
  }
  class Hero extends Actor.with({ speed: number(2) }) {
    hp = 3
    shots = 0
    ran = 0
    luck = 0
    stunned = 0
    asked: unknown[] = []
    body = animation(sprite('hero'))
    bag = { coins: 0, names: ['a'] }
    create() {
      this.start(this.play())
    }
    *play(): Script {
      for (;;) {
        const input = this.player!.input
        this.ran++
        this.luck = random()
        if (this.stunned > 0) this.stunned--
        else this.move(input.x * this.speed, input.y * this.speed)
        if (input.pressed('south')) {
          this.shots++
          spawn(Bullet, { x: this.x, y: this.y, vx: 4 })
          sound('beep').play(this)
        }
        if (input.pressed('east')) this.bag.coins++
        // A question for the server's service, and its answer waited for.
        if (input.pressed('north')) this.asked.push(yield* ask(services()).scored(2))
        yield wait()
      }
    }
    /** Asked by another machine: hurt, pushed and stunned, here where it lives. */
    hurt(by: number, push: number) {
      this.hp -= by
      this.x += push
      this.stunned = 10
      return this.hp
    }
    /** A script, asked: started as its own, answered when it ends. */
    *rest(updates: number): Script<string> {
      this.stunned = updates
      yield wait(updates)
      return 'rested'
    }
    draw() {
      screen.sprite(this.body.sprite)
      if (screen.viewer === this.player) screen.rect(-1, -12, 2, 2, '#ffff00')
    }
  }
  const services = (): InstanceType<typeof Game> => lu.use(Game)
  class Game extends Service {
    score = 0
    again = false
    heroes = new Map<number, InstanceType<typeof Hero>>()
    #secret = 42
    create() {
      this.start(this.welcome())
      this.start(this.goodbye())
      this.start(this.over())
      void this.#secret
    }
    add(p: import('../runtime/index').Player) {
      this.heroes.set(p.number, spawn(Hero, { x: 40 * p.number, y: 60 + p.number, player: p }))
    }
    /** Asked by a player's machine. */
    scored(points: number): number {
      this.score += points
      return this.score
    }
    /** Asked with actors: the ones it is given are this machine's copies of them (or its own). */
    between(a: Hero | null, b: Hero | null): (Hero | number | null)[] {
      return [b, a, a?.player?.number ?? null, b?.player?.number ?? null]
    }
    *welcome(): import('../runtime/index').Script {
      for (;;) this.add(yield* joined())
    }
    *over(): import('../runtime/index').Script {
      for (;;) {
        if (this.again) game.restart()
        yield wait()
      }
    }
    *goodbye(): import('../runtime/index').Script {
      for (;;) {
        const p = yield* left()
        this.heroes.get(p.number)?.remove()
        this.heroes.delete(p.number)
      }
    }
    ui() {
      screen.rect(0, 0, 1 + this.score, 1, '#ffffff')
    }
  }
  void find
  return { actors: { hero: Hero, bullet: Bullet, monster: Monster }, services: { game: Game } }
}

/** A server and its guests, for one test at a time: `end()` after each. */
export function stage() {
  const s = {
    sim: null as unknown as Sim,
    server: null as unknown as Host,
    friends: [] as Guest[],
    /** A new server, on a clock of its own (`seed`: the luck of its lines). */
    async start(options: { headless?: boolean; seed?: number } = {}) {
      s.sim = new Sim(options.seed)
      s.server = await host(s.sim, arena, data, options)
      return s.server
    },
    /** A guest joins, over `line`. */
    async friend(line: Line = {}, phase = 5) {
      const g = await join(s.sim, s.server, arena, data, line, phase)
      s.friends.push(g)
      return g
    },
    end() {
      for (const g of s.friends.splice(0)) g.leave()
      s.server?.stop()
      vi.restoreAllMocks()
    },
  }
  return s
}

/** The server's hero of a player, and a guest's copy of it. */
export const heroOf = (m: Host | Guest, n: number) => {
  const Hero = m.mod.actors!.hero as abstract new () => any
  return (m.m.world.worldActors().filter((a) => a instanceof Hero && !a.removed) as any[]).find((h) => h.player?.number === n)
}
