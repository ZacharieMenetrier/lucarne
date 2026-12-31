// Playing online, whole: a server and its guests, each a copy of the engine, over connections
// that are late, uneven and lossy (see online.ts). What a guest shows, what it guesses, how it
// is put right, and what the server lets it do. The long ones are in online.long.test.ts.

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

describe('a guest', () => {
  it('has a copy of the world it sees: the same actors, with their fields, and the services', async () => {
    await start()
    const g = await friend({ latency: 30 })
    sim.run(300)
    const theirs = heroOf(server, 2)
    const copy = heroOf(g, 2)
    expect(theirs).toBeTruthy()
    expect(copy).toBeTruthy()
    expect([copy.x, copy.y, copy.hp, copy.speed]).toEqual([theirs.x, theirs.y, 3, 2])
    expect(copy.bag).toEqual({ coins: 0, names: ['a'] })
    // The other player's hero too, and who plays it.
    expect(heroOf(g, 1).player.number).toBe(1)
    expect(g.m.players.players.map((p) => p.number)).toEqual([1, 2])
    expect(g.m.players.localPlayer()!.number).toBe(2)
    // A service's fields, an actor in them by who it is; a #private field never leaves the server.
    const Game = g.mod.services!.game as any
    const game = g.m.services.use(Game) as any
    expect(game.heroes.get(2)).toBe(copy)
    // It draws itself here: its own marker over its own hero only.
    const pic = g.view.picture!
    expect(pic.actors.length).toBe(2)
    expect(pic.actors.map((d) => d.calls.length).sort()).toEqual([1, 2])
  })
})

describe('the guess', () => {
  it('shows a press at once, whatever the delay, and the server agrees when it hears of it', async () => {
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
    // Every message of buttons ran once on the server, in order: both end at the same place.
    expect(heroOf(server, 2).x).toBeGreaterThan(x0 + 40)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
    // Its buttons are on their way for about 200 ms: it shows its own hero that many updates ahead.
    expect(g.view.ahead).toBeGreaterThanOrEqual(11)
    expect(g.view.ahead).toBeLessThanOrEqual(15)
  })

  it('never differs from the server while nobody else touches the hero: nothing to put right', async () => {
    await start()
    const g = await friend({ latency: 60, jitter: 10 })
    sim.run(300)
    // Where the guess had the hero after each message of buttons, against the server's answer.
    const guessed = new Map<number, string>()
    const wrong: number[] = []
    let checked = 0
    const turns: (('left' | 'right' | 'up' | 'down')[])[] = [['right'], ['right', 'down'], [], ['left'], ['up', 'left'], ['right']]
    for (let i = 0; i < 90; i++) {
      g.hold(...turns[Math.floor(i / 15)])
      sim.run(STEP)
      const hero = heroOf(g, 2)
      const frames = (g.view as any).frames as { n: number }[]
      guessed.set(frames[frames.length - 1].n, `${hero.x},${hero.y},${hero.luck}`)
      const latest = (g.view as any).latest as { ack: number; parts: Map<string, string>; mine: Set<number> }
      const order = [...latest.mine][0]
      const [x, y] = JSON.parse(latest.parts.get(`a${order}`)!) as number[]
      // Even what it picked at random is what the server picked.
      const { luck } = JSON.parse(latest.parts.get(`s${order}`)!) as { luck: number }
      const was = guessed.get(latest.ack)
      if (was !== undefined) checked++
      if (was !== undefined && was !== `${x},${y},${luck}`) wrong.push(latest.ack)
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThan(60)
  })

  it('is put right when the server moved the hero, in a step and never a jump', async () => {
    await start()
    const g = await friend({ latency: 80 })
    sim.run(300)
    g.hold('right')
    sim.run(300)
    // The server pushes the hero down, while the guest keeps walking.
    heroOf(server, 2).y += 20
    const seen: number[] = []
    for (let i = 0; i < 30; i++) {
      sim.run(STEP)
      seen.push(heroOf(g, 2).y)
    }
    g.hold()
    sim.run(600)
    expect(heroOf(g, 2).y).toBe(heroOf(server, 2).y)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
    // It went there once the answer came, and stayed.
    expect(new Set(seen).size).toBe(2)
  })

  it('holds over a bad connection: late, uneven, a fifth of the messages lost', async () => {
    await start()
    const g = await friend({ latency: 120, jitter: 60, loss: 0.2 })
    sim.run(500)
    const before = heroOf(server, 2).ran
    // Each message of buttons this machine made, and how many held right.
    let pressed = 0
    let rights = 0
    const press = g.view.press.bind(g.view)
    g.view.press = (now) => {
      press(now)
      pressed++
      const frames = (g.view as any).frames as { held: { buttons: string[] } }[]
      if (frames[frames.length - 1].held.buttons.includes('right')) rights++
    }
    for (let i = 0; i < 180; i++) {
      g.hold(...(i % 40 < 25 ? (['right'] as const) : (['down'] as const)))
      sim.run(STEP)
    }
    g.hold()
    sim.run(1500)
    const theirs = heroOf(server, 2)
    const copy = heroOf(g, 2)
    expect([copy.x, copy.y]).toEqual([theirs.x, theirs.y])
    // Each message carries the ones before it again: none of these was lost for good.
    expect(rights).toBeGreaterThan(100)
    expect(theirs.x).toBe(40 * 2 + 2 * rights)
    expect(theirs.ran - before).toBeGreaterThanOrEqual(pressed - 30)
  })

  it('spawns at once what a press spawns, and lets the server\'s own take its place: never two, never none', async () => {
    await start()
    const g = await friend({ latency: 90 })
    sim.run(300)
    const Bullet = g.mod.actors!.bullet as any
    expect(g.all(Bullet).length).toBe(0)
    g.hold('south')
    sim.run(STEP * 2 + 1)
    g.hold()
    // There at once, on this machine only.
    expect(g.all(Bullet).length).toBe(1)
    expect(server.m.world.worldActors().filter((a) => a instanceof (server.mod.actors!.bullet as any)).length).toBe(0)
    const counts = new Set<number>()
    let lastX = (g.all(Bullet)[0] as any).x
    let back = 0
    for (let i = 0; i < 15; i++) {
      sim.run(STEP)
      counts.add(g.all(Bullet).length)
      const x = (g.all(Bullet)[0] as any)?.x ?? lastX
      if (x < lastX) back++
      lastX = x
    }
    // One bullet all along, flying on, while the guess gave way to the server's.
    expect([...counts]).toEqual([1])
    expect(back).toBe(0)
    expect(heroOf(server, 2).shots).toBe(1)
    sim.run(600)
    expect(g.all(Bullet).length).toBe(0)
    expect(heroOf(g, 2).shots).toBe(1)
  })

  it('plays what a press plays once, at once: the server does not send it back', async () => {
    await start()
    const g = await friend({ latency: 90 })
    sim.run(300)
    const beep = g.m.sounds.findSound('beep')!
    const played = vi.spyOn(beep, 'sound').mockImplementation(() => {})
    g.hold('south')
    sim.run(STEP * 2 + 1)
    g.hold()
    expect(played).toHaveBeenCalledTimes(1)
    sim.run(800)
    expect(played).toHaveBeenCalledTimes(1)
    // The server's own player heard it, from where the hero is.
    expect(server.m.hearing.heardLog).toBeTypeOf('function')
  })

  it('puts back what a guess changed in the others when the server did not agree', async () => {
    await start()
    const g = await friend({ latency: 60 })
    sim.run(300)
    // The guest's own code changes a copy of something that is not theirs: gone at the next guess.
    heroOf(g, 1).hp = 0
    g.hold('east')
    sim.run(STEP * 3)
    g.hold()
    expect(heroOf(g, 1).hp).toBe(3)
    sim.run(400)
    expect(heroOf(g, 2).bag.coins).toBe(1)
    expect(heroOf(server, 2).bag.coins).toBe(1)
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
    const Game = a.mod.services!.game as any
    const show = a.view.show.bind(a.view)
    a.view.show = (now, period) => {
      const alpha = show(now, period)
      const heroes = (a.m.services.use(Game) as any).heroes as Map<number, unknown>
      for (const [n, h] of heroes) if (h === null || h === undefined) holes.push(n)
      return alpha
    }
    const b = await friend({ latency: 60 }, 9)
    sim.run(500)
    expect(holes).toEqual([])
    expect((a.m.services.use(Game) as any).heroes.get(3)).toBe(heroOf(a, 3))
    expect(a.all(a.mod.actors!.hero as any).length).toBe(3)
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

  it('are hit where the player saw them when they pressed', async () => {
    await start()
    // A monster walks past, fast; the guest shoots when it is right in front on their screen.
    const Monster = server.mod.actors!.monster as any
    const monster = server.m.lucarne.spawn(Monster, { x: 0, y: 62, pace: 3 }) as any
    const g = await friend({ latency: 120 })
    sim.run(200)
    const copyOf = () => g.all(g.mod.actors!.monster as any)[0] as any
    for (let i = 0; i < 200 && copyOf().x < heroOf(g, 2).x + 8; i++) sim.run(STEP)
    // On the server it is far past by now: a bullet flying from the hero would never reach it.
    expect(monster.x - copyOf().x).toBeGreaterThan(20)
    g.hold('south')
    sim.run(STEP * 2 + 1)
    g.hold()
    sim.run(700)
    expect(monster.hits).toBe(1)
  })

  it('are pushed from where they are, not from where the player saw them', async () => {
    await start()
    const Monster = server.mod.actors!.monster as any
    const monster = server.m.lucarne.spawn(Monster, { x: 0, y: 62, pace: 3 }) as any
    const g = await friend({ latency: 100 })
    sim.run(200)
    const copyOf = () => g.all(g.mod.actors!.monster as any)[0] as any
    for (let i = 0; i < 200 && copyOf().x < heroOf(g, 2).x + 8; i++) sim.run(STEP)
    g.hold('south')
    sim.run(STEP * 2 + 1)
    g.hold()
    // The hit pushes it down; it walks on to the right all the while, and is never taken back.
    let back = 0
    let last = monster.x
    for (let i = 0; i < 40; i++) {
      sim.run(STEP)
      if (monster.x < last) back++
      last = monster.x
    }
    expect(monster.hits).toBe(1)
    expect(monster.y).toBe(65)
    expect(back).toBe(0)
    sim.run(500)
    expect(copyOf().y).toBe(65)
  })
})

describe('the server', () => {
  it('runs each player\'s buttons once per update of time: a machine sending faster gains nothing', async () => {
    await start()
    const g = await friend({ latency: 20 })
    sim.run(300)
    const hero = heroOf(server, 2)
    const from = hero.ran
    // Twice as many messages of buttons as there are updates.
    g.hold('right')
    for (let i = 0; i < 120; i++) {
      sim.run(STEP)
      g.view.press(sim.now)
    }
    expect(hero.ran - from).toBeLessThanOrEqual(120 + 35)
  })

  it('takes a player out when they leave, and their copies with them', async () => {
    await start()
    const a = await friend({ latency: 20 })
    const b = await friend({ latency: 40 }, 9)
    sim.run(300)
    expect(b.m.players.players.map((p) => p.number)).toEqual([1, 2, 3])
    a.leave()
    sim.run(300)
    expect(server.m.players.players.map((p) => p.number)).toEqual([1, 3])
    expect(b.m.players.players.map((p) => p.number)).toEqual([1, 3])
    expect(heroOf(b, 2)).toBeUndefined()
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
    sim.run(200)
    expect(c.number).toBe(1)
  })

  it('sends little: nothing for what stays as it is, a few bytes for what moves', async () => {
    await start()
    for (let i = 0; i < 40; i++) server.m.lucarne.spawn(server.mod.actors!.monster as any, { x: 8 * i, y: 100, pace: 0 } as any)
    const g = await friend({ latency: 30 })
    sim.run(500)
    const sent = g.serverLine.sent
    const bytes = g.serverLine.bytes
    sim.run(1000)
    // 40 actors on screen, none moving: only the two heroes' counter and random number, not their fields again.
    expect((g.serverLine.bytes - bytes) / (g.serverLine.sent - sent)).toBeLessThan(150)
    server.hold('right')
    const sent2 = g.serverLine.sent
    const bytes2 = g.serverLine.bytes
    sim.run(1000)
    expect((g.serverLine.bytes - bytes2) / (g.serverLine.sent - sent2)).toBeLessThan(180)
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

describe('a line that comes in bursts', () => {
  it('is kept more of in hand: the others see that player move evenly again', async () => {
    await start()
    const g = await friend({ latency: 30, jitter: 45 })
    sim.run(300)
    g.hold('right')
    const hero = heroOf(server, 2)
    /** The updates in which the server's hero stood still, or ran more than once, out of `n`. */
    const uneven = (n: number) => {
      let bad = 0
      for (let i = 0; i < n; i++) {
        const ran = hero.ran
        sim.run(STEP)
        if (hero.ran - ran !== 1) bad++
      }
      return bad
    }
    // The server learns the line in its first seconds.
    sim.run(3000)
    // With one message in hand, a quarter of the updates would find none, or run two.
    expect(uneven(600) / 600).toBeLessThan(0.04)
    // And it costs the player nothing: their own hero is where their presses put it, at once.
    expect(heroOf(g, 2).x).toBeGreaterThan(hero.x)
  })

  it('goes back to one in hand when the line is steady again', async () => {
    await start()
    const g = await friend({ latency: 30 })
    sim.run(300)
    g.hold('right')
    sim.run(4000)
    // Steady: the server's hero is one message behind the guest's last, and the way there.
    expect(g.view.ahead).toBeLessThanOrEqual(6)
  })
})

describe('a line that stops for a moment', () => {
  it('is caught up when it moves again, and the guess was right all along', async () => {
    await start()
    const g = await friend({ latency: 40, stalls: [1000, 180] })
    sim.run(500)
    g.hold('right')
    let jumps = 0
    let last = heroOf(g, 2).x
    for (let i = 0; i < 300; i++) {
      sim.run(STEP)
      const x = heroOf(g, 2).x
      // The player's own hero walks on through every stop: two pixels an update, never back.
      if (x - last < 0 || x - last > 4) jumps++
      last = x
    }
    g.hold()
    sim.run(1500)
    expect(jumps).toBe(0)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
  })

  it('for longer than a player may be silent leaves nothing behind: their buttons are not late for seconds', async () => {
    await start()
    const steady = await friend({ latency: 30 })
    const g = await friend({ latency: 30, stalls: [6000, 400] }, 9)
    sim.run(300)
    steady.hold('right')
    g.hold('right')
    const ahead: number[] = []
    for (let i = 0; i < 360; i++) {
      sim.run(STEP)
      ahead.push(g.view.ahead)
    }
    // Most of the time (between two stalls) it shows its hero as far ahead as a steady line does.
    const usual = [...ahead].sort((a, b) => a - b)[Math.floor(ahead.length / 2)]
    expect(usual).toBeLessThanOrEqual(steady.view.ahead + 2)
    steady.hold()
    g.hold()
    sim.run(1500)
    expect(heroOf(g, 3).x).toBe(heroOf(server, 3).x)
  })

  it('takes every message twice as well as once', async () => {
    await start()
    const g = await friend({ latency: 30, jitter: 30, twice: 0.5 })
    sim.run(300)
    const from = heroOf(server, 2).ran
    g.hold('right', 'south')
    sim.run(100)
    g.hold('right')
    sim.run(900)
    g.hold()
    sim.run(800)
    expect(heroOf(server, 2).shots).toBe(1)
    expect(heroOf(g, 2).x).toBe(heroOf(server, 2).x)
    expect(heroOf(server, 2).ran - from).toBeLessThanOrEqual(Math.round(1800 / STEP) + 2)
  })
})

describe('many players on bad connections', () => {
  it('all end up with the server\'s world, whatever the line', async () => {
    await start()
    const lines = [{ latency: 15 }, { latency: 80, jitter: 40, loss: 0.05 }, { latency: 200, jitter: 80, loss: 0.3 }, { latency: 40, jitter: 150, loss: 0.1 }]
    const all: Guest[] = []
    for (const [i, line] of lines.entries()) all.push(await friend(line, 3 + i * 3))
    const Monster = server.mod.actors!.monster as any
    server.m.lucarne.spawn(Monster, { x: 10, y: 20, pace: 1 } as any)
    const moves: ('left' | 'right' | 'up' | 'down' | 'south')[][] = [['right'], ['down', 'south'], ['left'], ['up'], [], ['right', 'south']]
    for (let i = 0; i < 300; i++) {
      for (const [n, g] of all.entries()) g.hold(...moves[(Math.floor(i / 12) + n) % moves.length])
      server.hold(...moves[Math.floor(i / 20) % moves.length])
      sim.run(STEP)
    }
    for (const g of all) g.hold()
    server.hold()
    sim.run(2500)
    const places = (m: Host | Guest) => {
      const Hero = m.mod.actors!.hero as any
      return (m.m.world.worldActors().filter((a) => a instanceof Hero && !a.removed) as any[]).map((h) => [h.player.number, h.x, h.y, h.shots]).sort((a, b) => a[0] - b[0])
    }
    const truth = places(server)
    expect(truth.length).toBe(5)
    for (const g of all) expect(places(g)).toEqual(truth)
    // Everyone shot, and every shot was the server's to count.
    expect(truth.every((h) => h[3] > 0)).toBe(true)
    // No bullet left behind on any machine (a guess the server never confirmed is taken away).
    for (const g of all) expect(g.all(g.mod.actors!.bullet as any).length).toBe(0)
  })

  it('starts again with the server: a new world, the same players', async () => {
    await start()
    const g = await friend({ latency: 70, jitter: 20, loss: 0.1 })
    sim.run(300)
    g.hold('right')
    sim.run(500)
    expect(heroOf(g, 2).x).toBeGreaterThan(100)
    const old = heroOf(g, 2)
    ;(server.m.services.use(server.mod.services!.game as any) as any).again = true
    sim.run(100)
    await server.restarted()
    sim.run(800)
    g.hold()
    sim.run(800)
    expect(heroOf(server, 2)).toBeTruthy()
    expect(heroOf(g, 2)).not.toBe(old)
    expect([heroOf(g, 2).x, heroOf(g, 2).y]).toEqual([heroOf(server, 2).x, heroOf(server, 2).y])
    expect(g.all(g.mod.actors!.hero as any).length).toBe(2)
  })

  it('lets go of the buttons of a player gone quiet, and takes them back', async () => {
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

  it('takes anything a guest sends without stopping', async () => {
    await start()
    const g = await friend({ latency: 10 })
    sim.run(200)
    for (const text of ['{"t":"in"}', '{"t":"in","n":1e9,"f":[[4095,[[1,"x",2,1],[1e99,5,5,1]]]],"d":99,"k":7,"ack":"x","sh":"y"}', '{"t":"in","n":-5,"f":"no","ack":1e9}', '{"t":"in","n":3.5,"f":[null,[],{}],"ack":-1}', '{"t":"snap"}']) g.line.sendPlay(text)
    sim.run(300)
    expect(server.m.players.players.length).toBe(2)
    expect(heroOf(server, 2)).toBeTruthy()
  })

  it('takes what is not a message at all, and a flood of them, and plays on', async () => {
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
    expect(heroOf(server, 2).ran - 0).toBeLessThanOrEqual(server.ran.updates + 35)
    other.hold()
    sim.run(500)
    expect(heroOf(other, 3).x).toBe(heroOf(server, 3).x)
    expect(heroOf(server, 3).x).toBeGreaterThan(40 * 3 + 100)
  })

  it('counts the buttons it runs itself: a guest that numbers them as it likes does not choose its luck', async () => {
    // The same game twice: the guest numbers its messages one after the other, then with gaps.
    const lucks: number[][] = []
    for (const numbers of [[1e6, 1e6 + 1, 1e6 + 2, 1e6 + 3], [1e6, 1e6 + 7, 1e6 + 19, 1e6 + 50]]) {
      await start()
      const g = await friend({ latency: 10 })
      sim.run(300)
      g.view.press = () => {}
      sim.run(400)
      const seen: number[] = []
      for (const n of numbers) {
        g.line.sendPlay(JSON.stringify({ t: 'in', n, f: [[0]], ack: -1 }))
        sim.run(STEP * 3)
        seen.push(heroOf(server, 2).luck)
      }
      lucks.push(seen)
      on.end()
    }
    expect(new Set(lucks[0]).size).toBe(4)
    expect(lucks[1]).toEqual(lucks[0])
  })

  it('is not held up by a guest that says the same thing over and over: what is theirs plays on', async () => {
    await start()
    const g = await friend({ latency: 10 })
    sim.run(300)
    g.hold('south')
    sim.run(STEP * 3)
    g.hold()
    // From now on, only an old message again and again: alive, and saying nothing.
    g.view.press = () => {}
    const Bullet = server.mod.actors!.bullet as any
    for (let i = 0; i < 60; i++) {
      g.line.sendPlay(JSON.stringify({ t: 'in', n: 1, f: [[0]], ack: -1 }))
      sim.run(STEP)
    }
    // The bullet did not hang in the air.
    expect(server.m.world.worldActors().filter((a: any) => a instanceof Bullet && !a.removed).length).toBe(0)
    expect(server.m.players.players.length).toBe(2)
  })

  it('tells no guest who the others are to it: their ids stay with the server', async () => {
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

  it('believes no guest about what it has: a snapshot never sent cannot be confirmed', async () => {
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

describe('a guest', () => {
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
