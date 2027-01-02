// Playing online, for long and at random (see online.test.ts for the rest): clocks that are
// not quite the server's, and the same game played over and over on lines and with players
// that luck picks, which every machine must come out of with the server's world.

import './browser'
import { afterEach, describe, expect, it } from 'vitest'
import type { Sim, Guest, Host } from './online'
import { STEP, heroOf, stage } from './online.game'

const on = stage()
let sim: Sim
let server: Host
const friends = on.friends
async function start(options: { headless?: boolean; seed?: number } = {}) {
  server = await on.start(options)
  sim = on.sim
  return server
}
const friend = on.friend
afterEach(on.end)

describe('a guest whose clock is not the server\'s', () => {
  // A display at 60.6 or 59.4 frames a second: a hundredth off, more than any real one.
  for (const display of [60.6, 59.4]) {
    it(`plays on for half a minute at ${display} frames a second: no press lost, nothing piling up`, async () => {
      await start()
      const g = await friend({ latency: 40, jitter: 10, display })
      sim.run(500)
      const hero = heroOf(server, 2)
      let pressed = 0
      const press = g.view.press.bind(g.view)
      g.view.press = (now) => {
        press(now)
        pressed++
      }
      for (let i = 0; i < 1800; i++) {
        g.hold(...(i % 90 < 30 ? (['right'] as const) : (['left'] as const)))
        sim.run(STEP)
        if (i % 90 === 45) g.hold('right')
      }
      g.hold()
      sim.run(1000)
      // The server has the hero where its own machine has it, and heard of every update of it
      // (its machine skips one now and then, to keep the server's pace).
      expect(hero.x).toBe(heroOf(g, 2).x)
      expect(heroOf(g, 2).ran - hero.ran).toBeLessThan(12)
      expect(heroOf(g, 2).ran - hero.ran).toBeGreaterThanOrEqual(0)
      expect(hero.ran).toBeGreaterThanOrEqual(pressed - 5)
      // Nothing piled up on the way: the server is a few updates behind, no more.
      expect(server.m.players.playerNumbered(2)!.input.x).toBe(0)
    })
  }
})

// The same game played many times over, each on other lines, with other players coming and
// going and pressing what luck has them press: whatever happened, once everyone lets go, every
// machine shows the server's world.
describe('whatever happens', () => {
  const BUTTONS = ['left', 'right', 'up', 'down', 'south', 'east'] as const
  for (let seed = 1; seed <= 4; seed++) {
    it(`every machine ends up with the server's world (run ${seed})`, async () => {
      await start({ seed: seed * 7919 })
      const pick = (n: number) => Math.floor(sim.random() * n)
      const line = () => ({
        latency: pick(220),
        jitter: pick(4) ? pick(100) : 0,
        loss: pick(3) ? sim.random() * 0.3 : 0,
        twice: pick(4) ? 0 : 0.2,
        stalls: pick(4) ? undefined : ([600 + pick(900), 60 + pick(160)] as [number, number]),
        display: pick(3) ? undefined : 59.4 + sim.random() * 1.2,
      })
      const all: Guest[] = []
      for (let i = 0; i < 1 + pick(3); i++) all.push(await friend(line(), 1 + pick(15)))
      const Monster = server.mod.actors!.monster as any
      const monsters: any[] = []
      for (let i = 0; i < 500; i++) {
        for (const g of all) if (!pick(10)) g.hold(...BUTTONS.filter(() => !pick(3)))
        if (!pick(15)) server.hold(...BUTTONS.filter(() => !pick(3)))
        const what = pick(400)
        if (what < 2 && all.length < 5) all.push(await friend(line(), 1 + pick(15)))
        else if (what < 4 && all.length > 1) {
          const [gone] = all.splice(pick(all.length), 1)
          gone.leave()
          friends.splice(friends.indexOf(gone), 1)
        } else if (what < 8 && monsters.length < 6) monsters.push(server.m.lucarne.spawn(Monster, { x: pick(300), y: pick(140), pace: pick(3) - 1 } as any))
        else if (what < 10 && monsters.length) monsters.splice(pick(monsters.length), 1)[0].remove()
        else if (what < 12) (server.m.services.use(server.mod.services!.game as any) as any).score += 1 + pick(5)
        else if (what < 13) {
          // The game starts again: a new world, and everyone joins it.
          ;(server.m.services.use(server.mod.services!.game as any) as any).again = true
          monsters.length = 0
        }
        sim.run(STEP)
        await server.restarted()
      }
      for (const g of all) g.hold()
      server.hold()
      // Monsters stop, bullets end, the slowest line delivers.
      for (const m of monsters) m.pace = 0
      sim.run(4000)
      const world = (m: Host | Guest) => {
        const Hero = m.mod.actors!.hero as any
        const actors = m.m.world.worldActors().filter((a) => !a.removed) as any[]
        return {
          heroes: actors.filter((a) => a instanceof Hero).map((h) => [h.player?.number, h.x, h.y, h.shots, h.hp, h.bag.coins]).sort((a, b) => a[0] - b[0]),
          // The ones on the screen: a guest is not sent what walked far off it.
          monsters: actors.filter((a) => a instanceof (m.mod.actors!.monster as any) && a.x >= 0 && a.x <= 320).map((k) => [k.x, k.y, k.hits]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]),
          bullets: actors.filter((a) => a instanceof (m.mod.actors!.bullet as any)).length,
          score: (m.m.services.use(m.mod.services!.game as any) as any).score,
          players: m.m.players.players.map((p) => p.number),
        }
      }
      const truth = world(server)
      expect(truth.heroes.length).toBe(all.length + 1)
      expect(truth.bullets).toBe(0)
      for (const g of all) {
        expect(g.ended).toBe(null)
        expect(world(g)).toEqual(truth)
      }
    })
  }
})
