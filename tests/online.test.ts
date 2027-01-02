// Playing online, whole: a server and its guests, each a copy of the engine, over connections
// that are late, uneven and lossy (see online.ts). What a guest shows, what lives on its own
// machine and how the others see it, how machines ask each other, and what the server lets a
// guest do. The long ones are in online.long.test.ts.

import './browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Sim, Guest, Host } from './online'
import { STEP, heroOf, stage } from './online.game'

const on = stage()
let sim: Sim
let server: Host
async function start(options: { headless?: boolean; seed?: number } = {}) {
  server = await on.start(options)
  sim = on.sim
  return server
}
const friend = on.friend
afterEach(on.end)

const gameOf = (m: Host | Guest) => m.m.services.use(m.mod.services!.game as any) as any
const all = (m: Host | Guest, name: string) => m.m.world.worldActors().filter((a) => a instanceof (m.mod.actors![name] as any) && !a.removed) as any[]

describe('a guest', () => {
  it('has a copy of the world it sees: the same actors, with their fields, and the services', async () => {
    await start()
    const g = await friend({ latency: 30 })
    sim.run(300)
    const theirs = heroOf(server, 1)
    const copy = heroOf(g, 1)
    expect(theirs).toBeTruthy()
    expect(copy).toBeTruthy()
    expect([copy.x, copy.y, copy.hp, copy.speed]).toEqual([theirs.x, theirs.y, 3, 2])
    expect(copy.bag).toEqual({ coins: 0, names: ['a'] })
    expect(copy.player.number).toBe(1)
    expect(g.m.players.players.map((p) => p.number)).toEqual([1, 2])
    expect(g.m.players.localPlayer()!.number).toBe(2)
    // A service's fields, an actor in them by who it is: the copy, or this machine's own.
    expect(gameOf(g).heroes.get(1)).toBe(copy)
    expect(gameOf(g).heroes.get(2)).toBe(heroOf(g, 2))
    // It draws itself here: its own marker over its own hero only.
    const pic = g.view.picture!
    expect(pic.actors.length).toBe(2)
    expect(pic.actors.map((d) => d.calls.length).sort()).toEqual([1, 2])
  })

  it('passes over what is not a snapshot', async () => {
    await start()
    const g = await friend({ latency: 10 })
    sim.run(200)
    g.hold('right')
    for (const text of ['', 'null', '{', '7', '{"t":"snap"}', '{"t":"snap","u":"x","b":-1,"k":0,"e":0,"i":0,"d":{}}', '{"t":"snap","u":1e9,"b":123456,"k":0,"e":0,"i":0,"d":{"s":"no"}}']) g.serverLine.sendPlay(text)
    sim.run(500)
    g.hold()
    sim.run(500)
    expect(g.ended).toBe(null)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
  })
})

describe('a player’s own actor', () => {
  it('lives on their machine: the server spawns it, their machine runs its create() and its scripts', async () => {
    await start()
    const g = await friend({ latency: 100 })
    sim.run(400)
    const mine = heroOf(g, 2)
    const theirs = heroOf(server, 2)
    // The same actor on both, by number; the server's is a copy, and ran nothing itself.
    expect(g.m.world.trackOf(mine).order).toBe(server.m.world.trackOf(theirs).order)
    expect(g.m.world.trackOf(mine).replica).toBe(false)
    expect(server.m.world.trackOf(theirs).replica).toBe(true)
    expect(server.m.world.trackOf(theirs).tasks).toBe(null)
    expect(mine.player).toBe(g.m.players.localPlayer())
    expect(theirs.player.number).toBe(2)
    // Its script counts here, and the server hears of it.
    expect(mine.ran).toBeGreaterThan(10)
    expect(theirs.ran).toBeGreaterThan(5)
    expect(theirs.ran).toBeLessThanOrEqual(mine.ran)
    // The server's own player's hero lives on the server, as always.
    expect(server.m.world.trackOf(heroOf(server, 1)).replica).toBe(false)
    expect(g.m.world.trackOf(heroOf(g, 1)).replica).toBe(true)
  })

  it('answers a press at once, whatever the delay, and the server follows', async () => {
    await start()
    const g = await friend({ latency: 100 })
    sim.run(400)
    const x0 = heroOf(g, 2).x
    expect(heroOf(server, 2).x).toBe(x0)
    g.hold('right')
    // Two of its own updates later it has moved here, and the server knows nothing yet.
    sim.run(STEP * 2 + 1)
    expect(heroOf(g, 2).x).toBeGreaterThan(x0)
    expect(heroOf(server, 2).x).toBe(x0)
    sim.run(500)
    g.hold()
    sim.run(600)
    expect(heroOf(server, 2).x).toBeGreaterThan(x0 + 40)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
    expect(heroOf(g, 2).y).toBe(heroOf(server, 2).y)
  })

  it('is never put back: it moves one step per update of its machine, on any line', async () => {
    for (const line of [{ latency: 0 }, { latency: 150, jitter: 50, loss: 0.05 }, { latency: 300, jitter: 100, loss: 0.2 }, { latency: 80, stalls: [700, 180] as [number, number] }]) {
      await start()
      const g = await friend(line)
      sim.run(600)
      g.hold('right')
      const xs: number[] = []
      for (let i = 0; i < 120; i++) {
        sim.run(STEP)
        xs.push(heroOf(g, 2).x)
      }
      const steps = xs.slice(1).map((x, i) => x - xs[i])
      // Its speed, every update: never a step back, never a leap.
      expect(new Set(steps), JSON.stringify(line)).toEqual(new Set([2]))
      g.hold()
      sim.run(2500)
      expect(heroOf(server, 2).x, JSON.stringify(line)).toBe(heroOf(g, 2).x)
      on.end()
    }
  })

  it('is seen by the others moving evenly, a little late', async () => {
    await start()
    const a = await friend({ latency: 60, jitter: 20 })
    const b = await friend({ latency: 40, jitter: 20 }, 9)
    sim.run(500)
    a.hold('right')
    sim.run(400)
    const onServer: number[] = []
    const onOther: number[] = []
    for (let i = 0; i < 90; i++) {
      sim.run(STEP)
      onServer.push(heroOf(server, 2).x)
      onOther.push(heroOf(b, 2).x)
    }
    for (const xs of [onServer, onOther]) {
      const steps = xs.slice(1).map((x, i) => x - xs[i])
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
      expect(Math.max(...steps)).toBeLessThanOrEqual(6)
      // Mostly its own pace: one update of its machine per update of theirs.
      expect(steps.filter((s) => s === 2).length).toBeGreaterThan(60)
    }
    expect(heroOf(b, 2).x).toBeLessThan(heroOf(a, 2).x)
    a.hold()
    sim.run(1000)
    expect(heroOf(b, 2).x).toBe(heroOf(a, 2).x)
    expect(heroOf(server, 2).x).toBe(heroOf(a, 2).x)
  })

  it('spawns what lives on its machine too: there at once, once on every machine, under one number', async () => {
    await start()
    const g = await friend({ latency: 80 })
    const other = await friend({ latency: 30 }, 9)
    sim.run(400)
    g.hold('south')
    sim.run(STEP + 1)
    g.hold()
    // There at once on the machine that shot.
    expect(all(g, 'bullet').length).toBe(1)
    expect(all(server, 'bullet').length).toBe(0)
    const order = g.m.world.trackOf(all(g, 'bullet')[0]).order
    expect(order).toBeGreaterThanOrEqual(2e9)
    let most = 0
    let seen = 0
    let seenByOther = 0
    for (let i = 0; i < 40; i++) {
      sim.run(STEP)
      most = Math.max(most, all(g, 'bullet').length, all(server, 'bullet').length, all(other, 'bullet').length)
      const theirs = all(server, 'bullet')[0]
      if (theirs) {
        seen++
        expect(server.m.world.trackOf(theirs).order).toBe(order)
        expect(server.m.world.trackOf(theirs).replica).toBe(true)
      }
      if (all(other, 'bullet').length) seenByOther++
    }
    expect(most).toBe(1)
    expect(seen).toBeGreaterThan(10)
    expect(seenByOther).toBeGreaterThan(10)
    sim.run(600)
    // It flew its 20 updates and removed itself: gone everywhere.
    for (const m of [g, server, other]) expect(all(m, 'bullet').length).toBe(0)
    expect(heroOf(server, 2).shots).toBe(1)
    expect(heroOf(other, 2).shots).toBe(1)
  })

  it('plays what it plays at once, once, and the others hear it too', async () => {
    await start()
    const g = await friend({ latency: 60 })
    const other = await friend({ latency: 20 }, 9)
    sim.run(400)
    const mine = vi.spyOn(g.m.sounds.findSound('beep')!, 'sound')
    const theirs = vi.spyOn(other.m.sounds.findSound('beep')!, 'sound')
    g.hold('south')
    sim.run(STEP + 1)
    g.hold()
    expect(mine).toHaveBeenCalledTimes(1)
    sim.run(800)
    // Not sent back to the one who played it; the other player heard it once.
    expect(mine).toHaveBeenCalledTimes(1)
    expect(theirs).toHaveBeenCalledTimes(1)
  })

  it('goes when the server removes it, and is gone on the server when its machine removes it', async () => {
    await start()
    const g = await friend({ latency: 50 })
    sim.run(400)
    const mine = heroOf(g, 2)
    // The server takes it out (the round is over): their machine removes it.
    heroOf(server, 2).remove()
    sim.run(400)
    expect(mine.removed).toBe(true)
    expect(heroOf(g, 2)).toBeUndefined()
    expect(heroOf(server, 2)).toBeUndefined()
    // A new one for them, which their own script then removes: gone on the server too.
    gameOf(server).add(server.m.players.playerNumbered(2))
    sim.run(400)
    const again = heroOf(g, 2)
    expect(again).toBeTruthy()
    expect(again).not.toBe(mine)
    expect(heroOf(server, 2)).toBeTruthy()
    g.m.phase.inPhase('update', () => again.remove())
    sim.run(400)
    expect(heroOf(server, 2)).toBeUndefined()
    expect(heroOf(g, 2)).toBeUndefined()
  })

  it('takes out of a guest’s machine what the server removed of its spawns', async () => {
    await start()
    const g = await friend({ latency: 50 })
    sim.run(400)
    g.hold('south')
    sim.run(STEP + 1)
    g.hold()
    sim.run(150)
    const theirs = all(server, 'bullet')[0]
    expect(theirs).toBeTruthy()
    const mine = all(g, 'bullet')[0]
    server.m.phase.inPhase('update', () => theirs.remove())
    sim.run(200)
    // Refused: removed on the machine it lived on, before its 20 updates, and not made again on the server.
    expect(mine.removed).toBe(true)
    expect(mine.life).toBeLessThan(20)
    expect(all(server, 'bullet').length).toBe(0)
  })
})

describe('a copy', () => {
  it('cannot be changed: what tries is told to ask', async () => {
    await start()
    const g = await friend({ latency: 20 })
    sim.run(300)
    const copy = heroOf(g, 1)
    const away = heroOf(server, 2)
    const inUpdate = (m: Host | Guest, fn: () => void) => () => m.m.phase.inPhase('update', fn)
    expect(inUpdate(g, () => copy.move(1, 0))).toThrow(/lives on the server: here it is a copy.*ask\(actor\)/)
    expect(inUpdate(g, () => (copy.x = 5))).toThrow(/lives on the server/)
    expect(inUpdate(g, () => copy.remove())).toThrow(/lives on the server/)
    expect(inUpdate(g, () => copy.start(copy.play()))).toThrow(/lives on the server/)
    expect(inUpdate(server, () => away.place(1, 2))).toThrow(/lives on player 2's machine/)
    // A guest's machine spawns for its own player only, and does not start the game again.
    expect(inUpdate(g, () => g.m.lucarne.spawn(g.mod.actors!.hero as any, { player: g.m.players.playerNumbered(1) } as any))).toThrow(/player 1 plays on another machine/)
  })

  it('shows what its machine says, whatever a script here wrote on it', async () => {
    await start()
    const g = await friend({ latency: 40 })
    sim.run(300)
    // A field written on a copy (no check can see it) is undone at the next snapshot shown.
    heroOf(g, 1).hp = 99
    sim.run(200)
    expect(heroOf(g, 1).hp).toBe(3)
  })
})

describe('asking', () => {
  it('a thing that lives here is simply called, at once', async () => {
    await start()
    sim.run(100)
    const hero = heroOf(server, 1)
    let got: unknown = 'nothing'
    server.m.phase.inPhase('update', () => {
      const answer = server.m.lucarne.ask(hero).hurt(1, 5)
      expect(hero.hp).toBe(2)
      got = answer[Symbol.iterator]().next()
    })
    // Its answer is there without waiting.
    expect(got).toEqual({ done: true, value: 2 })
  })

  it('the server asks a player’s actor, which deals with it on its machine', async () => {
    await start()
    const g = await friend({ latency: 70, jitter: 20, loss: 0.1 })
    sim.run(500)
    const x = heroOf(g, 2).x
    const answers: unknown[] = []
    const Asker = server.m.lucarne
    class Probe extends Asker.Service {
      *go(): any {
        answers.push(yield* Asker.ask(heroOf(server, 2) as any).hurt(1, 30))
        answers.push(yield* Asker.ask(heroOf(server, 2) as any).rest(20))
      }
    }
    void Probe
    // Asked from a script of the server's own service.
    const game = gameOf(server)
    server.m.phase.inPhase('update', () => game.start(Probe.prototype.go.call(game)))
    sim.run(1500)
    // Hurt and pushed where it lives, once (whatever the line lost); the answers came back.
    expect(heroOf(g, 2).hp).toBe(2)
    expect(heroOf(g, 2).x).toBe(x + 30)
    expect(heroOf(server, 2).hp).toBe(2)
    expect(heroOf(server, 2).x).toBe(x + 30)
    expect(answers).toEqual([2, 'rested'])
  })

  it('a player’s actor asks the server’s, and waits for the answer', async () => {
    await start()
    const g = await friend({ latency: 60, loss: 0.1 })
    sim.run(400)
    g.hold('north')
    sim.run(STEP + 1)
    g.hold()
    const ran = heroOf(g, 2).ran
    sim.run(60)
    // Its script waits for the answer meanwhile.
    expect(heroOf(g, 2).ran).toBe(ran)
    sim.run(800)
    expect(gameOf(server).score).toBe(2)
    expect(heroOf(g, 2).asked).toEqual([2])
    expect(heroOf(g, 2).ran).toBeGreaterThan(ran + 10)
    // The bullet of a guest's machine hits the server's monster: it asks, the monster counts.
    const Monster = server.mod.actors!.monster as any
    const m = server.m.lucarne.spawn(Monster, { x: heroOf(g, 2).x + 30, y: heroOf(g, 2).y, pace: 0 } as any) as any
    sim.run(300)
    g.hold('south')
    sim.run(STEP + 1)
    g.hold()
    sim.run(800)
    expect(m.hits).toBe(1)
    expect(m.y).toBe(heroOf(g, 2).y + 3)
    expect(all(g, 'bullet').length).toBe(0)
    expect(all(g, 'monster')[0].hits).toBe(1)
  })

  it('a player’s actor asks another player’s: the server passes it on, and the answer back', async () => {
    await start()
    const a = await friend({ latency: 40 })
    const b = await friend({ latency: 90, jitter: 20 }, 9)
    sim.run(500)
    const answers: unknown[] = []
    const lu = a.m.lucarne
    const mine = heroOf(a, 2)
    const theirs = heroOf(a, 3)
    a.m.phase.inPhase('update', () =>
      mine.start(
        (function* (): any {
          answers.push(yield* lu.ask(theirs).hurt(2, -7))
        })(),
      ),
    )
    const x = heroOf(b, 3).x
    sim.run(1200)
    expect(answers).toEqual([1])
    expect(heroOf(b, 3).hp).toBe(1)
    expect(heroOf(b, 3).x).toBe(x - 7)
    expect(heroOf(a, 3).hp).toBe(1)
    expect(heroOf(server, 3).hp).toBe(1)
  })

  it('carries actors, each found again on the machine asked, and in its answer', async () => {
    await start()
    const g = await friend({ latency: 40 })
    sim.run(400)
    const answers: unknown[][] = []
    const lu = g.m.lucarne
    const mine = heroOf(g, 2)
    g.m.phase.inPhase('update', () =>
      mine.start(
        (function* (): any {
          answers.push((yield* lu.ask(gameOf(g)).between(mine, heroOf(g, 1))) as unknown[])
        })(),
      ),
    )
    sim.run(600)
    // Its own hero and the copy of the server's, there and back.
    expect(answers).toEqual([[heroOf(g, 1), mine, 2, 1]])
    expect(answers[0][0]).toBe(heroOf(g, 1))
    expect(answers[0][1]).toBe(mine)
    // One the server spawned itself, and one this machine spawned.
    const monster = server.m.lucarne.spawn(server.mod.actors!.monster as any, { x: 10, y: 20, pace: 0 } as any)
    sim.run(300)
    g.hold('south')
    sim.run(STEP + 1)
    g.hold()
    sim.run(100)
    const got: unknown[][] = []
    g.m.phase.inPhase('update', () =>
      mine.start(
        (function* (): any {
          got.push((yield* lu.ask(gameOf(g)).between(all(g, 'monster')[0], all(g, 'bullet')[0])) as unknown[])
        })(),
      ),
    )
    const bullet = all(g, 'bullet')[0]
    sim.run(150)
    expect(bullet).toBeTruthy()
    expect(got[0].slice(0, 2)).toEqual([bullet, all(g, 'monster')[0]])
    void monster
  })

  it('refuses what is not a method of the game, and what cannot be sent', async () => {
    await start()
    const g = await friend({ latency: 20 })
    sim.run(300)
    const lu = g.m.lucarne
    const copy = heroOf(g, 1)
    const inUpdate = (fn: () => void) => () => g.m.phase.inPhase('update', fn)
    expect(inUpdate(() => (lu.ask(copy) as any).nothing())).toThrow(/has no method nothing\(\) of its own/)
    expect(inUpdate(() => (lu.ask(copy) as any).move(1, 1))).toThrow(/has no method move\(\) of its own/)
    expect(inUpdate(() => (lu.ask(copy) as any).hp)).toThrow(/has no method hp\(\)/)
    expect(inUpdate(() => (lu.ask(copy) as any).hurt(() => 1, 0))).toThrow(/cannot be sent to another machine/)
  })

  it('answers nothing for what is gone, and when the player asked has left', async () => {
    await start()
    const g = await friend({ latency: 50 })
    sim.run(400)
    const answers: unknown[] = []
    const lu = server.m.lucarne
    const game = gameOf(server)
    const away = heroOf(server, 2)
    server.m.phase.inPhase('update', () =>
      game.start(
        (function* (): any {
          answers.push(yield* lu.ask(away).rest(600))
          answers.push('after')
        })(),
      ),
    )
    sim.run(300)
    expect(answers).toEqual([])
    g.leave()
    sim.run(300)
    expect(answers).toEqual([undefined, 'after'])
  })
})

describe('what the latest snapshot names', () => {
  it('is there at once: a service never reads null for an actor that was just created', async () => {
    await start()
    const a = await friend({ latency: 40, jitter: 30 })
    sim.run(300)
    // Another player joins: the service's map names their hero in the latest snapshot, a moment
    // before the snapshot shown for the others has that hero.
    const holes: number[] = []
    const show = a.view.show.bind(a.view)
    a.view.show = (now, period) => {
      const alpha = show(now, period)
      for (const [n, h] of gameOf(a).heroes as Map<number, unknown>) if (h === null || h === undefined) holes.push(n)
      return alpha
    }
    const b = await friend({ latency: 60 }, 9)
    // And for the one who joins: their own hero, built on their machine, is in the map from the first frame.
    const mine: unknown[] = []
    const showB = b.view.show.bind(b.view)
    b.view.show = (now, period) => {
      const alpha = showB(now, period)
      const heroes = gameOf(b).heroes as Map<number, unknown>
      if (heroes.has(3)) mine.push(heroes.get(3))
      return alpha
    }
    sim.run(500)
    expect(mine.length).toBeGreaterThan(10)
    expect(mine.every((h) => h === heroOf(b, 3))).toBe(true)
    expect(holes).toEqual([])
    expect(gameOf(a).heroes.get(3)).toBe(heroOf(a, 3))
    expect(all(a, 'hero').length).toBe(3)
    void b
  })
})

describe('the others', () => {
  it('are shown where the server had them, a little in the past, moving one update at a time', async () => {
    await start()
    const g = await friend({ latency: 50, jitter: 30, loss: 0.1 })
    sim.run(400)
    server.hold('right')
    const xs: number[] = []
    for (let i = 0; i < 60; i++) {
      sim.run(STEP)
      xs.push(heroOf(g, 1).x)
    }
    // Never backwards, and never more than a few updates at once (a snapshot lost is skipped).
    const steps = xs.slice(1).map((x, i) => x - xs[i])
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...steps)).toBeLessThanOrEqual(8)
    expect(heroOf(g, 1).x).toBeLessThan(heroOf(server, 1).x)
    server.hold()
    sim.run(500)
    expect(heroOf(g, 1).x).toBe(heroOf(server, 1).x)
  })
})

describe('the server', () => {
  it('takes a player out when they leave, and what lived on their machine with them', async () => {
    await start()
    const a = await friend({ latency: 20 })
    const b = await friend({ latency: 40 }, 9)
    sim.run(300)
    expect(b.m.players.players.map((p) => p.number)).toEqual([1, 2, 3])
    a.hold('south')
    sim.run(STEP * 3)
    a.leave()
    sim.run(300)
    expect(server.m.players.players.map((p) => p.number)).toEqual([1, 3])
    expect(b.m.players.players.map((p) => p.number)).toEqual([1, 3])
    expect(heroOf(server, 2)).toBeUndefined()
    expect(heroOf(b, 2)).toBeUndefined()
    expect(all(server, 'bullet').length).toBe(0)
    expect(all(b, 'bullet').length).toBe(0)
    expect(a.ended).toBe('closed')
  })

  it('with nobody at it has no player of its own: the first to join is player 1', async () => {
    await start({ headless: true })
    expect(server.m.players.players.length).toBe(0)
    expect(server.m.players.localPlayer()).toBeNull()
    const a = await friend({ latency: 30 })
    const b = await friend({ latency: 50 }, 9)
    sim.run(300)
    expect(server.m.players.players.map((p) => p.number)).toEqual([1, 2])
    expect([a.number, b.number]).toEqual([1, 2])
    a.hold('right')
    sim.run(500)
    a.hold()
    sim.run(400)
    expect(heroOf(server, 1).x).toBeGreaterThan(40 + 40)
    expect(heroOf(a, 1).x).toBe(heroOf(server, 1).x)
    expect(heroOf(b, 1).x).toBe(heroOf(server, 1).x)
    // Player 1 may leave such a server, and the next to join takes the number.
    a.leave()
    sim.run(300)
    expect(server.m.players.players.map((p) => p.number)).toEqual([2])
    const c = await friend({ latency: 30 }, 3)
    sim.run(300)
    expect(c.number).toBe(1)
    // Their hero is a new one, and theirs: nothing of the player before is left under the number.
    expect(heroOf(c, 1).ran).toBeLessThan(40)
    expect(server.m.world.trackOf(heroOf(server, 1)).lives).toBe(1)
  })

  it('reads every player’s buttons, for its own scripts (the game’s menus)', async () => {
    await start()
    const g = await friend({ latency: 40 })
    sim.run(300)
    g.hold('left', 'east')
    sim.run(200)
    const input = server.m.players.playerNumbered(2)!.input
    expect([input.x, input.down('east')]).toEqual([-1, true])
    g.hold()
    sim.run(200)
    expect([input.x, input.down('east')]).toEqual([0, false])
  })

  it('sends little: nothing for what stays as it is, a few bytes for what moves', async () => {
    await start()
    for (let i = 0; i < 40; i++) server.m.lucarne.spawn(server.mod.actors!.monster as any, { x: 8 * i, y: 100, pace: 0 } as any)
    const g = await friend({ latency: 30 })
    sim.run(500)
    const sent = g.serverLine.sent
    const bytes = g.serverLine.bytes
    const up = g.line.sent
    const upBytes = g.line.bytes
    sim.run(1000)
    // 40 actors on screen, none moving: only the heroes' counter and random number, not their fields again.
    expect((g.serverLine.bytes - bytes) / (g.serverLine.sent - sent)).toBeLessThan(150)
    // And from the guest: its buttons, and the little that changed of its hero.
    expect((g.line.bytes - upBytes) / (g.line.sent - up)).toBeLessThan(150)
    server.hold('right')
    const sent2 = g.serverLine.sent
    const bytes2 = g.serverLine.bytes
    sim.run(1000)
    expect((g.serverLine.bytes - bytes2) / (g.serverLine.sent - sent2)).toBeLessThan(180)
  })

  it('starts again with the game: a new world, the same players, their actors anew on their machines', async () => {
    await start()
    const g = await friend({ latency: 70, jitter: 20, loss: 0.1 })
    sim.run(300)
    g.hold('right')
    sim.run(500)
    expect(heroOf(g, 2).x).toBeGreaterThan(100)
    const old = heroOf(g, 2)
    gameOf(server).again = true
    sim.run(100)
    await server.restarted()
    sim.run(800)
    g.hold()
    sim.run(800)
    expect(heroOf(server, 2)).toBeTruthy()
    expect(heroOf(g, 2)).not.toBe(old)
    expect(old.removed).toBe(true)
    expect([heroOf(g, 2).x, heroOf(g, 2).y]).toEqual([heroOf(server, 2).x, heroOf(server, 2).y])
    expect(all(g, 'hero').length).toBe(2)
    // It runs again, from the start.
    expect(heroOf(g, 2).ran).toBeGreaterThan(20)
    expect(heroOf(g, 2).ran).toBeLessThan(110)
  })

  it('holds still what is a player’s while their machine says nothing, and goes on when it is back', async () => {
    await start()
    const g = await friend({ latency: 30 })
    sim.run(300)
    g.hold('right')
    sim.run(300)
    // Their page is hidden: nothing comes any more.
    const press = g.view.press
    g.view.press = () => {}
    sim.run(400)
    const x = heroOf(server, 2).x
    expect(server.m.players.playerNumbered(2)!.input.down('right')).toBe(false)
    sim.run(400)
    expect(heroOf(server, 2).x).toBe(x)
    g.view.press = press
    sim.run(500)
    expect(heroOf(server, 2).x).toBeGreaterThan(x + 30)
    g.hold()
    sim.run(500)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
  })
})

describe('what a guest sends', () => {
  it('never sets what lives on the server, or on another player’s machine', async () => {
    await start()
    const g = await friend({ latency: 10 })
    const other = await friend({ latency: 10 }, 9)
    sim.run(300)
    const Monster = server.mod.actors!.monster as any
    const monster = server.m.lucarne.spawn(Monster, { x: 10, y: 20, pace: 0 } as any) as any
    const o = (a: unknown) => server.m.world.trackOf(a as any).order
    const kind = (lives: number) => JSON.stringify(['hero', null, 0, 0, 2, lives])
    // A changed client: it says the monster, the server's hero and the other guest's are its own.
    const parts: [string, string][] = []
    for (const a of [monster, heroOf(server, 1), heroOf(server, 3)]) parts.push([`k${o(a)}`, kind(2)], [`a${o(a)}`, '[500,500,0,1]'], [`s${o(a)}`, '{"hp":-5,"hits":99}'])
    // And it names actors in the server's own range, and in another player's.
    parts.push(['k77', kind(2)], ['a77', '[1,1,0,1]'], ['s77', '{}'], [`k${3e9 + 5}`, kind(3)], [`a${3e9 + 5}`, '[1,1,0,1]'], [`s${3e9 + 5}`, '{}'])
    const count = server.m.world.worldActors().length
    for (let i = 0; i < 30; i++) {
      g.line.sendPlay(JSON.stringify({ t: 'in', n: 5000 + i, f: [[0]], ack: -1, o: { s: parts }, ob: -1 }))
      sim.run(STEP)
    }
    sim.run(300)
    expect([monster.x, monster.y, monster.hits]).toEqual([10, 20, 0])
    expect(heroOf(server, 1).hp).toBe(3)
    expect(heroOf(server, 3).hp).toBe(3)
    expect(heroOf(server, 3).x).toBe(heroOf(other, 3).x)
    expect(server.m.world.worldActors().filter((a) => !a.removed).length).toBe(count)
  })

  it('is taken without stopping, whatever it is', async () => {
    await start()
    const g = await friend({ latency: 10 })
    sim.run(200)
    const texts = [
      '{"t":"in"}',
      '{"t":"in","n":1e9,"f":[[4095,[[1,"x",2,1],[1e99,5,5,1]]]],"d":99,"k":7,"ack":"x"}',
      '{"t":"in","n":-5,"f":"no","ack":1e9}',
      '{"t":"in","n":3.5,"f":[null,[],{}],"ack":-1}',
      '{"t":"snap"}',
      '{"t":"in","n":9000,"f":[[0]],"o":{"s":[["k2000000001","nonsense"],["a2000000001","{"],["s2000000001","[]"],["kx","[]"],["k-1","[1]"]],"d":"no"},"ob":-1}',
      '{"t":"in","n":9001,"f":[[0]],"o":{"s":[["k2000000002","[\\"nobody\\",null,0,0,0,2]"],["k2000000003","[\\"hero\\",null,\\"x\\",[1],9,2]"],["a2000000003","[null,\\"y\\"]"],["s2000000003","{\\"bag\\":{\\"$\\":\\"c\\",\\"c\\":\\"Nope\\",\\"v\\":7}}"]]},"ob":-1}',
      '{"t":"in","n":9002,"f":[[0]],"o":"x","ob":"y","e":[[1,["a","x"]],[2,["a",1,"{","hurt","[]"]],[3,["a",2,"{\\"$\\":\\"a\\",\\"o\\":0}","constructor","[]"]],[4,["a",3,"{\\"$\\":\\"a\\",\\"o\\":0}","hurt","not json"]],[5,["r",99,"{"]],[6,["s","nope",[1,2],0]],[7,["s","beep","x",77]],[8,"x"],[9,["zz"]]],"ea":"q"}',
    ]
    for (const text of texts) {
      g.line.sendPlay(text)
      sim.run(STEP * 3)
    }
    sim.run(300)
    expect(server.m.players.players.length).toBe(2)
    expect(heroOf(server, 2)).toBeTruthy()
    // What it asked of the server's hero by no method of the game's was not run.
    expect(heroOf(server, 1).hp).toBe(3)
    expect(server.ran.updates).toBeGreaterThan(20)
  })

  it('that is not a message at all, or a flood of them, is played through', async () => {
    await start()
    const g = await friend({ latency: 10 })
    const other = await friend({ latency: 10 }, 9)
    sim.run(200)
    other.hold('right')
    const updates = server.ran.updates
    for (const text of ['', 'null', '[]', '7', '"in"', '{', '{"t":"hello"}', 'x'.repeat(100000), '{"t":"in","n":5,"f":[[1]],"ack":"__proto__"}']) {
      g.line.sendPlay(text)
      g.line.sendControl(text)
    }
    // Ten thousand messages in a second: each a press of every button, numbered far ahead.
    for (let i = 0; i < 100; i++) {
      for (let k = 0; k < 100; k++) g.line.sendPlay(JSON.stringify({ t: 'in', n: 1e6 + i * 100 + k, f: [[4095], [4095], [4095]], ack: -1 }))
      sim.run(10)
    }
    sim.run(300)
    // The server ran its updates on time, the flooder is one player like another, and the other plays on.
    expect(server.ran.updates - updates).toBe(Math.round(1300 / STEP))
    expect(server.m.players.players.length).toBe(3)
    other.hold()
    sim.run(500)
    expect(heroOf(other, 3).x).toBe(heroOf(server, 3).x)
    expect(heroOf(server, 3).x).toBeGreaterThan(40 * 3 + 100)
  })

  it('tells it no more of the others than it needs: their ids stay with the server', async () => {
    await start()
    const g = await friend({ latency: 10 })
    const other = await friend({ latency: 10 }, 9)
    sim.run(300)
    const real = server.m.players.players.map((p: any) => p.id)
    const shown = g.m.players.players.map((p: any) => p.id)
    expect(shown.length).toBe(3)
    for (const [i, id] of shown.entries()) if (i !== 1) expect(real).not.toContain(id)
    // The same name on every machine, and the same from one moment to the next.
    expect(other.m.players.players[0].id).toBe(shown[0])
  })

  it('cannot confirm a snapshot that was never sent', async () => {
    await start()
    const g = await friend({ latency: 10 })
    sim.run(300)
    let whole = 0
    const control = g.serverLine.sendControl
    g.serverLine.sendControl = (text) => {
      whole++
      control(text)
    }
    // "I have snapshot one billion": believed, every next snapshot would be a whole one.
    for (let i = 0; i < 60; i++) {
      g.line.sendPlay(JSON.stringify({ t: 'in', n: 1000 + i, f: [[0]], ack: 1e9 }))
      sim.run(STEP)
    }
    expect(whole).toBe(0)
  })
})

describe('a difference between two snapshots', () => {
  it('says only what changed of a long part, and leads to the same snapshot', async () => {
    const { diff, apply } = await import('../runtime/net/wire')
    const base = new Map([['s1', '{"hp":3,"name":"Åsa 🎈","coins":10,"bag":[1,2,3]}'], ['a1', '[1,2]'], ['k1', 'gone']])
    const cases = [
      '{"hp":3,"name":"Åsa 🎈","coins":11,"bag":[1,2,3]}',
      '{"hp":2,"name":"Åsa 🎈","coins":10,"bag":[1,2,3,4]}',
      '{"hp":3,"name":"Åsa 🎉","coins":10,"bag":[1,2,3]}',
      '{"hp":3,"name":"Åsa 🎈","coins":10,"bag":[1,2,3]}!',
      '{"hp":3,"name":"Åsa 🎈","coins":10,"bag":[1,2,3]}{"hp":3,"name":"Åsa 🎈","coins":10,"bag":[1,2,3]}',
      '{"hp":3,"bag":[1,2,3]}',
      'x',
    ]
    for (const text of cases) {
      const next = new Map([['s1', text], ['a1', '[1,3]'], ['n', 'new']])
      const d = JSON.parse(JSON.stringify(diff(base, next)))
      expect(apply(base, d)).toEqual(next)
      expect(d.d).toEqual(['k1'])
    }
    // One counter of many fields: a few characters, not the fields again.
    const d = diff(base, new Map([...base, ['s1', cases[0]]]))
    expect(d.s).toEqual([['s1', '1', 33, 15]])
    // What came is checked: a difference that does not fit what it is made from changes nothing.
    expect(apply(base, { s: [['s1', 'x', 400, 2], ['s1', 'x', -1, 2], ['zz', 'x', 1, 1]] as any }).get('s1')).toBe(base.get('s1'))
  })
})

describe('many players on bad connections', () => {
  it('all end up with the same world, whatever the line', async () => {
    await start()
    const lines = [{ latency: 15 }, { latency: 80, jitter: 40, loss: 0.05 }, { latency: 200, jitter: 80, loss: 0.3 }, { latency: 40, jitter: 150, loss: 0.1 }]
    const guests: Guest[] = []
    for (const [i, line] of lines.entries()) guests.push(await friend(line, 3 + i * 3))
    const Monster = server.mod.actors!.monster as any
    const monster = server.m.lucarne.spawn(Monster, { x: 10, y: 20, pace: 1 } as any) as any
    const moves: ('left' | 'right' | 'up' | 'down' | 'south')[][] = [['right'], ['down', 'south'], ['left'], ['up'], [], ['right', 'south']]
    for (let i = 0; i < 300; i++) {
      for (const [n, g] of guests.entries()) g.hold(...moves[(Math.floor(i / 12) + n) % moves.length])
      server.hold(...moves[Math.floor(i / 20) % moves.length])
      sim.run(STEP)
    }
    for (const g of guests) g.hold()
    server.hold()
    sim.run(3000)
    const places = (m: Host | Guest) => all(m, 'hero').map((h) => [h.player.number, h.x, h.y, h.shots, h.hp]).sort((a, b) => a[0] - b[0])
    const truth = places(server)
    expect(truth.length).toBe(5)
    for (const g of guests) expect(places(g)).toEqual(truth)
    expect(truth.every((h) => h[3] > 0)).toBe(true)
    // No bullet left behind on any machine, and everyone agrees on the monster.
    for (const m of [server, ...guests]) expect(all(m, 'bullet').length).toBe(0)
    for (const g of guests) for (const m of all(g, 'monster')) expect([m.x, m.hits]).toEqual([monster.x, monster.hits])
  })

  it('take every message twice as well as once', async () => {
    await start()
    const g = await friend({ latency: 60, jitter: 30, twice: 0.5, loss: 0.1 })
    sim.run(400)
    g.hold('right', 'south')
    sim.run(STEP + 1)
    g.hold('right')
    sim.run(500)
    g.hold('north')
    sim.run(STEP + 1)
    g.hold()
    sim.run(1500)
    // One shot, one question, one answer: nothing ran twice.
    expect(heroOf(server, 2).shots).toBe(1)
    expect(gameOf(server).score).toBe(2)
    expect(heroOf(g, 2).asked).toEqual([2])
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
  })
})
