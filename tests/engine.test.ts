// The engine as games use it: declarations, actors, services, scripts, freezing, animations,
// saves, randomness and restarts. Each test builds a small game from classes and plays it
// update by update, as the runner does.

import { beforeEach, describe, expect, it } from 'vitest'
import { fakeCanvas } from './browser'
import { describeGameError, drawGame, loadGame, playGame, startGame, updateGame, type GameData, type GameModule } from '../runtime/engine'
import { DEFAULT_SETTINGS, game } from '../runtime/game'
import { forceInput, input, sampleInput } from '../runtime/input'
import { editedCells, map, mapAt, setMaps, worldText, type MapData, type TilesetData } from '../runtime/maps'
import { tileCode } from '../runtime/tilecodes'
import { clearTile, setTile, tileAt } from '../runtime/tiles'
import { blameOf, inPhase } from '../runtime/phase'
import { Runner } from '../runtime/runner'
import { screen } from '../runtime/screen'
import { attachScreen } from '../runtime/frame'
import { canvasPainter } from '../runtime/canvas'
import { Service, registerServices, serviceNamed, use } from '../runtime/services'
import { sprite, type SpriteData } from '../runtime/sprites'
import { press, signal, until, wait, waitingScripts, type Script, type ScriptHandle } from '../runtime/scripts'
import { time } from '../runtime/time'
import { animation } from '../runtime/animation'
import { MemoryStore, allSaves, openSaves, saves, savesFromOutside } from '../runtime/saves'
import { random, seedRandom } from '../runtime/random'
import { flag, link, number, oneOf, place, string, text } from '../runtime/values'
import { camera } from '../runtime/camera'
import { Actor, actorsIn, addMap, byId, find, pictureActor, placeActors, registerActors, schemaOf, showWorld, spawn, worldActors } from '../runtime/world'

const sheet = {} as CanvasImageSource
const spriteData = (name: string, durations = [100], extra: Partial<SpriteData> = {}): SpriteData => ({ name, frameWidth: 8, frameHeight: 8, durations, sheet, ...extra })

beforeEach(() => loadGame({ sprites: [spriteData('hero'), spriteData('walk', [50, 50, 50, 50]), spriteData('guard')] }))

/** Updates the game `n` times with these buttons held, as the runner does. */
function step(n = 1, buttons: string[] = []) {
  forceInput({ buttons: buttons as never })
  try {
    for (let i = 0; i < n; i++) {
      sampleInput()
      updateGame()
    }
  } finally {
    forceInput(null)
  }
}

/** A map placing actors, for the start sequence. */
function room(actors: MapData['actors'], name = 'room', x = 0): MapData {
  return { name, x, y: 0, width: 20, height: 12, tilesets: [], planes: [new Uint32Array(240)], actors, sprites: [] }
}

/** Starts a game made of these classes and data, as the runner does (steps 1 to 7). */
async function play(mod: GameModule, data: GameData = {}, seed = 1) {
  await playGame({ sprites: [spriteData('hero'), spriteData('walk', [50, 50, 50, 50]), spriteData('guard')], ...data }, async () => mod, seed)
}

describe('declarations', () => {
  it('are read from the class header, in order, the parent\'s first', () => {
    class Guard extends Actor.with({ speed: number(0.5), mode: oneOf('idle', 'patrol'), post: place(), face: sprite('guard') }) {}
    class Boss extends Guard.with({ phase: number(1), speed: number(2) }) {}
    expect(schemaOf(Boss).declarations.map((d) => [d.name, d.kind, d.value])).toEqual([
      ['speed', 'number', 2],
      ['mode', 'oneOf', 'idle'],
      ['post', 'place', null],
      ['face', 'sprite', 'guard'],
      ['phase', 'number', 1],
    ])
    expect(schemaOf(Guard).declarations.find((d) => d.name === 'mode')!.options).toEqual(['idle', 'patrol'])
    const b = spawn(Boss)
    expect([b.speed, b.mode, b.post, b.face.name, b.phase]).toEqual([2, 'idle', null, 'guard', 1])
  })

  it('refuse what is no declaration, and a key declared again as another kind', () => {
    expect(() => Actor.with({ speed: 3 } as never)).toThrow('"speed" in the header of a class extending Actor is not a declaration: use number(), string(), text(), flag(), place(), oneOf(), link() or sprite().')
    class Guard extends Actor.with({ speed: number(1) }) {}
    expect(() => Guard.with({ speed: text('fast') })).toThrow('speed is a number in Guard: a class extending it declares it again only as a number')
  })

  it('check map values against the schema, oneOf included, naming the map and the variable', () => {
    class Guard extends Actor.with({ mode: oneOf('idle', 'patrol'), shy: flag() }) {}
    registerActors({ guard: Guard })
    setMaps(16, [], [room([{ actor: 'guard', id: 'aaaaaaaa', x: 8, y: 16, values: { mode: 'run' } }])])
    expect(() => placeActors()).toThrow('maps/room.json: "mode" of the guard must be one of "idle", "patrol", not "run".')
    setMaps(16, [], [room([{ actor: 'guard', id: 'aaaaaaaa', x: 8, y: 16, values: { gold: 3 } }])])
    expect(() => placeActors()).toThrow('maps/room.json sets "gold", but the guard declares nothing named so')
  })

  it('hold a text by its name; a map names one the game has, without values', () => {
    class Sign extends Actor.with({ says: text('hello'), then: text() }) {}
    const start = (values: Record<string, unknown>) => {
      loadGame({ texts: { languages: ['en'], sections: [], texts: { hello: { en: 'Hello' }, coins: { en: '{n} coins' } }, about: {} } })
      registerActors({ sign: Sign })
      setMaps(16, [], [room([{ actor: 'sign', id: 'aaaaaaaa', x: 8, y: 16, values }])])
      placeActors()
      return find(Sign)!
    }
    const sign = start({ then: 'hello' })
    expect([sign.says, sign.then, spawn(Sign).then]).toEqual(['hello', 'hello', null])
    // A string is any: nothing is looked up.
    class Note extends Actor.with({ label: string('Hello!') }) {}
    expect([spawn(Note).label, spawn(Note, { label: 'bye' }).label]).toEqual(['Hello!', 'bye'])
    expect(() => spawn(Note, { label: 3 as never })).toThrow('"label" is declared as string')
    expect(() => start({ says: 'bye' })).toThrow('maps/room.json: "says" of the sign is the text "bye": there is none with this name.')
    expect(() => start({ says: 'coins' })).toThrow('it takes values (n)')
    expect(() => start({ says: ['Hello!'] })).toThrow('"says" of the sign must be the name of a text, not ["Hello!"]')
    expect(() => spawn(Sign, { says: null as never })).toThrow('"says" is declared as text')
  })

  it('refuse a plain field that hides a declared value', () => {
    class Guard extends Actor.with({ speed: number(1) }) {
      speed = 2
    }
    expect(() => spawn(Guard)).toThrow('speed is declared in the header, and a field of the class sets it again')
  })

  it('let spawn set only what the header declares, and the position', () => {
    class Guard extends Actor.with({ speed: number(1) }) {
      mood = 'calm'
    }
    // @ts-expect-error: a plain field cannot be set from outside
    expect(() => spawn(Guard, { mood: 'angry' })).toThrow('spawn(Guard): "mood" is not declared in its header (its declarations: speed). Plain fields cannot be set from outside.')
    const g = spawn(Guard, { speed: 3, x: 5 })
    expect([g.speed, g.x, g.y]).toEqual([3, 5, 0])
  })
})

describe('construction', () => {
  it('lets field initializers see the values set on the map and by spawn', () => {
    class Guard extends Actor.with({ face: sprite('guard'), speed: number(1) }) {
      body = animation(this.face)
      twice = this.speed * 2
    }
    const g = spawn(Guard, { face: sprite('hero'), speed: 4 })
    expect([g.body.sprite.name, g.twice]).toEqual(['hero', 8])
  })

  it('puts every placed actor in the world before any create(), so links resolve there', async () => {
    const seen: unknown[] = []
    class Door extends Actor {}
    class Lever extends Actor.with({ door: link(Door) }) {
      create() {
        seen.push(worldActors().length, this.door?.id)
      }
    }
    await play({ actors: { lever: Lever, door: Door } }, {
      maps: [room([{ actor: 'lever', id: 'lever001', x: 8, y: 8, values: { door: 'door0001' } }, { actor: 'door', id: 'door0001', x: 40, y: 8, values: {} }])],
    })
    expect(seen).toEqual([2, 'door0001'])
  })

  it('never builds an actor with new', () => {
    class Hero extends Actor {}
    expect(() => new Hero()).toThrow('never new: spawn(Hero, values) or place it on a map.')
  })

  it('refuses an actor class with an update()', () => {
    class Old extends Actor {
      // @ts-expect-error: actors have no update()
      update() {}
    }
    expect(() => registerActors({ old: Old })).toThrow('Actors have no update(): start a script in create()')
  })
})

describe('spawn and remove', () => {
  it('runs create() before spawn returns, and a script it starts to its first yield', () => {
    const log: string[] = []
    class Hero extends Actor {
      create() {
        this.start(this.go())
        log.push('created')
      }
      *go(): Script {
        log.push('started')
        yield wait()
        log.push('woke')
      }
    }
    spawn(Hero)
    expect(log).toEqual(['started', 'created'])
    step()
    expect(log).toEqual(['started', 'created', 'woke'])
  })

  it('takes a removed actor out of every query at once, runs its finally blocks, and refuses what it is asked after', () => {
    const log: string[] = []
    class Coin extends Actor {
      create() {
        this.start(this.spin())
      }
      *spin(): Script {
        try {
          for (;;) yield wait()
        } finally {
          log.push('finally')
        }
      }
    }
    const c = spawn(Coin, { x: 5, y: 5 })
    c.remove()
    expect(log).toEqual(['finally'])
    expect(find(Coin)).toBe(null)
    expect(actorsIn({ x: 0, y: 0, width: 10, height: 10 })).toEqual([])
    expect(() => c.move(1, 0)).toThrow('Coin (spawned) was removed: keep its id, or check .removed.')
    expect(() => c.touching()).toThrow('was removed')
    expect(c.x).toBe(5)
    c.remove()
  })

  it('ends the script of an actor that removes itself, at once', () => {
    const log: string[] = []
    class Bomb extends Actor {
      create() {
        this.start(this.tick())
      }
      *tick(): Script {
        try {
          yield wait(2)
          this.remove()
          log.push('after')
        } finally {
          log.push('finally')
        }
      }
    }
    spawn(Bomb)
    step(3)
    expect(log).toEqual(['finally'])
    expect(waitingScripts()).toEqual([])
  })

  it('finds what an actor touches: boxes that overlap, feet inside a box', () => {
    class Hero extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 4 } }) {}
    class Coin extends Actor {}
    const h = spawn(Hero, { x: 50, y: 50 })
    const c = spawn(Coin, { x: 52, y: 48 })
    spawn(Coin, { x: 80, y: 48 })
    expect(h.touching(Coin)).toEqual([c])
    expect(c.touching()).toEqual([h])
    expect(h.touching(Hero)).toEqual([])
  })
})

describe('scripts', () => {
  it('wake in the order they started waiting', () => {
    const log: string[] = []
    class Talker extends Actor.with({ name: string() }) {
      create() {
        this.start(this.talk())
      }
      *talk(): Script {
        for (;;) {
          yield wait()
          log.push(this.name)
        }
      }
    }
    spawn(Talker, { name: 'a' })
    spawn(Talker, { name: 'b' })
    step(2)
    expect(log).toEqual(['a', 'b', 'a', 'b'])
  })

  it('wait whole numbers of updates, at least one', () => {
    class Hero extends Actor {}
    const h = spawn(Hero)
    const log: number[] = []
    h.start(
      (function* (): Script {
        yield wait(3)
        log.push(time.ticks)
        yield wait()
        log.push(time.ticks)
      })(),
    )
    step(5)
    // A wait ends at the start of an update (time.ticks counts the updates done).
    expect(log).toEqual([2, 3])
    expect(() => h.start((function* () { yield wait(-1) })())).toThrow('wait(n) takes a whole number of updates, 0 or more')
    expect(() => h.start((function* () { yield wait(1.5) })())).toThrow('wait(n) takes a whole number')
    expect(() => wait()).toThrow('wait() only works in a script: yield wait(30) inside a function* started with start().')
  })

  it('go on at once through wait(0), and stop a loop that never waits', () => {
    class Hero extends Actor {}
    const h = spawn(Hero)
    const log: string[] = []
    h.start(
      (function* (): Script {
        // A cooldown already spent: no wait, the same update.
        yield wait(0)
        log.push(`went on at ${time.ticks}`)
        yield wait(2)
        log.push(`waited to ${time.ticks}`)
      })(),
    )
    expect(log).toEqual(['went on at 0'])
    step(2)
    // As wait(2) from anywhere: it ends at the start of the second update (ticks counts those done).
    expect(log).toEqual(['went on at 0', 'waited to 1'])
    // A delay that stays 0 in a loop: stopped at its line instead of freezing the page.
    let n = 0
    expect(() =>
      h.start(
        (function* (): Script {
          for (;;) {
            n++
            yield wait(0)
          }
        })(),
      ),
    ).toThrow('wait(0) 1000 times in one update')
    expect(n).toBe(1001)
  })

  it('count wait(0) in one update only: a loop that waits too goes on for good', () => {
    class Hero extends Actor {}
    let n = 0
    spawn(Hero).start(
      (function* (): Script {
        for (;;) {
          for (let i = 0; i < 400; i++) yield wait(0)
          n++
          yield wait()
        }
      })(),
    )
    expect(() => step(5)).not.toThrow()
    expect(n).toBeGreaterThan(4)
  })

  it('are each started once: the same one again is refused, started or yielded', () => {
    class Hero extends Actor {}
    const h = spawn(Hero)
    const once = (function* (): Script { yield wait(5) })()
    h.start(once)
    expect(() => h.start(once)).toThrow('This script was started already: call its function* again for another one.')
    expect(() => h.start((function* (): Script { yield once })())).toThrow('This script was started already: yield a new call of its function*.')
  })

  it('give a press to the press() waiters first, and take it', () => {
    const log: string[] = []
    const seen: boolean[] = []
    class Hero extends Actor {
      create() {
        this.start(this.look())
        this.start(this.talk())
      }
      *look(): Script {
        for (;;) {
          yield wait()
          seen.push(input.pressed('south'), input.down('south'))
        }
      }
      *talk(): Script {
        yield press('south')
        log.push('talked')
      }
    }
    spawn(Hero)
    step(1, ['south'])
    expect(log).toEqual(['talked'])
    // The script took the press: the other one sees the button held, not pressed.
    expect(seen).toEqual([false, true])
  })

  it('check until() from the next update on, even when it is already true', () => {
    const log: number[] = []
    class Hero extends Actor {
      create() {
        this.start(this.go())
      }
      *go(): Script {
        yield until(() => true)
        log.push(time.ticks)
      }
    }
    spawn(Hero)
    expect(log).toEqual([])
    step()
    expect(log).toEqual([0])
  })

  it('refuse a change of the game in an until() condition', () => {
    class Hero extends Actor {}
    const h = spawn(Hero)
    h.start((function* (): Script { yield until(() => { h.x = 3; return true }) })())
    expect(() => step()).toThrow('setting x in an until() condition: an until() condition only reads.')
  })

  it('wake on a signal once, at the update after it was emitted', () => {
    const rang = signal()
    const log: number[] = []
    class Bell extends Actor {
      create() {
        this.start(this.listen())
      }
      *listen(): Script {
        for (;;) {
          yield rang
          log.push(time.ticks)
        }
      }
    }
    spawn(Bell)
    rang.emit()
    rang.emit()
    expect(log).toEqual([])
    step()
    expect(log).toEqual([0])
    step(2)
    expect(log).toEqual([0])
  })

  it('wait for another script through its handle, and run yield sub() as yield* sub()', () => {
    const log: unknown[] = []
    class Hero extends Actor {
      create() {
        this.start(this.main())
      }
      *count(): Script<number> {
        yield wait(2)
        return 7
      }
      *main(): Script {
        const n = yield this.count()
        log.push(n)
        const h: ScriptHandle = this.start(this.count())
        yield h
        log.push(h.done)
      }
    }
    spawn(Hero)
    step(2)
    expect(log).toEqual([7])
    step(3)
    expect(log).toEqual([7, true])
  })

  it('refuse a wrong yield, a function given to start(), and a finally block that waits', () => {
    class Hero extends Actor {}
    const h = spawn(Hero)
    expect(() => h.start((function* () { yield 5 })() as never)).toThrow('A script yields wait(), press(), tap(), until(), a signal, a script handle, an animation\'s play() or shows(), or another script — got 5.')
    function* patrol(): Script {
      yield wait()
    }
    expect(() => h.start(patrol as never)).toThrow('start() takes a running script: this.start(this.patrol()), with the ().')
    const stuck = h.start((function* (): Script {
      try {
        yield wait(10)
      } finally {
        yield wait()
      }
    })())
    expect(() => stuck.stop()).toThrow('A finally block cannot wait')
  })

  it('stop the game on an error, naming the owner, and the seed', () => {
    class Guard extends Actor {
      create() {
        this.start(this.fail())
      }
      *fail(): Script {
        yield wait()
        throw new Error('oops')
      }
    }
    registerActors({ guard: Guard })
    setMaps(16, [], [room([{ actor: 'guard', id: 'k3f9a2x1', x: 8, y: 8, values: {} }])])
    placeActors()
    let err: unknown
    try {
      step()
    } catch (e) {
      err = e
    }
    expect(blameOf(err)).toBe('guard k3f9a2x1')
    expect(describeGameError(err, 1234567)).toBe('guard k3f9a2x1: oops\n\nseed 1234567')
  })
})

describe('freezing', () => {
  class Walker extends Actor {
    steps = 0
    create() {
      this.start(this.walk())
    }
    *walk(): Script {
      for (;;) {
        yield wait()
        this.steps++
      }
    }
  }

  it('stops a frozen actor\'s scripts, and only its own', async () => {
    await play({ actors: { walker: Walker } })
    const a = spawn(Walker)
    const b = spawn(Walker)
    step(2)
    a.frozen = true
    step(5)
    expect([a.steps, b.steps, time.ticks]).toEqual([2, 7, 7])
    a.frozen = false
    step(1)
    expect([a.steps, b.steps]).toEqual([3, 8])
  })

  it('freezes every actor with game.frozen, the ones created meanwhile too, and never services', async () => {
    class Counter extends Service {
      n = 0
      create() {
        this.start(this.count())
      }
      *count(): Script {
        for (;;) {
          yield wait()
          this.n++
        }
      }
    }
    await play({ services: { counter: Counter }, actors: { walker: Walker } })
    const a = spawn(Walker)
    a.frozen = true
    game.frozen = true
    const b = spawn(Walker)
    step(3)
    expect([a.steps, b.steps, use(Counter).n, game.frozen]).toEqual([0, 0, 3, true])
    // Turning it off leaves each actor's own freeze as it was.
    game.frozen = false
    step(2)
    expect([a.steps, b.steps, a.frozen]).toEqual([0, 2, true])
  })

  it('counts a frozen actor\'s waits in the updates it ran only', async () => {
    const log: number[] = []
    class Clock extends Actor {
      create() {
        this.start(this.tick())
      }
      *tick(): Script {
        yield wait(3)
        log.push(time.ticks)
      }
    }
    await play({})
    const c = spawn(Clock)
    step(1)
    c.frozen = true
    step(10)
    c.frozen = false
    step(2)
    // Ran updates 1, 12 and 13: woken at the start of the 13th.
    expect(log).toEqual([12])
  })

  it('skips a frozen actor\'s press waits: the press stays for others', async () => {
    const log: string[] = []
    class Talker extends Actor {
      create() {
        this.start(this.talk())
      }
      *talk(): Script {
        yield press('south')
        log.push('talked')
      }
    }
    await play({})
    const t = spawn(Talker)
    t.frozen = true
    step(1, ['south'])
    expect(log).toEqual([])
    expect(input.pressed('south')).toBe(true)
    t.frozen = false
    step(1)
    step(1, ['south'])
    expect(log).toEqual(['talked'])
  })

  it('is set only where the game may change, as true or false', async () => {
    await play({})
    const w = spawn(Walker)
    expect(() => inPhase('draw', () => (w.frozen = true))).toThrow('setting frozen during draw')
    expect(() => inPhase('draw', () => (game.frozen = true))).toThrow('setting game.frozen during draw')
    expect(() => (w.frozen = 1 as never)).toThrow('.frozen = 1: it is true or false.')
  })

  it('lets services move frozen actors', async () => {
    class Cutscene extends Service {
      *run(hero: Actor): Script {
        for (let i = 0; i < 3; i++) {
          hero.move(1, 0)
          yield wait()
        }
      }
    }
    await play({ services: { cutscene: Cutscene } })
    const hero = spawn(Walker)
    game.frozen = true
    const c = use(Cutscene)
    c.start(c.run(hero))
    step(3)
    expect([hero.x, hero.steps, time.ticks]).toEqual([3, 0, 3])
  })
})

describe('services', () => {
  it('are built in file-name order, on demand when used while building, then created', async () => {
    const log: string[] = []
    class A extends Service {
      b = use(B)
      constructor() {
        super()
        log.push('a')
      }
      create() {
        log.push('create a')
      }
    }
    class B extends Service {
      constructor() {
        super()
        log.push('b')
      }
      create() {
        log.push('create b')
      }
    }
    await play({ services: { b: B, a: A } })
    expect(log).toEqual(['b', 'a', 'create a', 'create b'])
    expect(use(A).b).toBe(use(B))
  })

  it('say which use each other while being built', async () => {
    class A extends Service {
      b: Service = use(B)
    }
    class B extends Service {
      a = use(A)
    }
    await expect(play({ services: { a: A, b: B } })).rejects.toThrow('a.ts and b.ts use each other while being constructed: call use() inside a method.')
  })

  it('are refused an update(), and draw() or ui() unless they are the game service', () => {
    class Old extends Service {
      // @ts-expect-error: services have no update()
      update() {}
    }
    expect(() => registerServices({ old: Old })).toThrow('Services have no update()')
    class Hud extends Service {
      ui() {}
    }
    expect(() => registerServices({ hud: Hud })).toThrow('only services/game.ts draws: add this to its ui()')
    class Game extends Service {
      ui() {}
    }
    expect(() => registerServices({ game: Game })).not.toThrow()
  })

  it('are refused at the top of a file, and for a class that is no service', () => {
    class Lost extends Service {}
    expect(() => use(Lost)).toThrow('not a service of the game')
    expect(() => inPhase('top-level', () => use(Lost))).toThrow('use() at the top of a file: call it in a field or a method.')
    expect(() => new (Lost as unknown as new () => Service)()).toThrow('never new: use(Lost)')
  })

  it('draw the ground and the UI from the game service only', async () => {
    class Game extends Service {
      draw() {
        screen.rect(0, 0, 1, 1, '#3a3')
      }
      ui() {
        screen.rect(0, 0, 1, 1, '#fff')
      }
    }
    await play({ services: { game: Game } })
    const calls: unknown[][] = []
    attachScreen(canvasPainter(fakeCanvas(320, 176, calls).canvas))
    drawGame(1)
    expect(calls.map((c) => c[0])).toEqual(['rect', 'rect'])
    expect(() => inPhase('draw', () => (game.frozen = true))).toThrow()
  })
})

describe('animations', () => {
  it('compute their frame from how long they played, from the sprite\'s durations', () => {
    class Hero extends Actor {
      body = animation(sprite('walk'))
    }
    const h = spawn(Hero)
    expect(h.body.frame).toBe(0)
    step(4)
    // 4 updates: 66.7 ms, in the second frame of 50 ms.
    expect(h.body.frame).toBe(1)
  })

  it('give the frame they show, where they are, as a sprite: its points and boxes those of that frame', () => {
    loadGame({ sprites: [spriteData('walk', [50, 50, 50, 50], { points: [0, 1, 2, 3].map((x) => ({ hand: { x, y: 5 } })) })] })
    class Hero extends Actor {
      body = animation(sprite('walk'))
    }
    const h = spawn(Hero)
    expect(h.body.sprite.point('hand')).toEqual({ x: 0, y: 5 })
    step(4)
    expect(h.body.sprite.frame).toBe(1)
    expect(h.body.sprite.point('hand')).toEqual({ x: 1, y: 5 })
    h.body.x = 10
    h.body.y = -2
    h.body.flipX = true
    expect([h.body.sprite.x, h.body.sprite.y, h.body.sprite.flipX]).toEqual([10, -2, true])
    expect(h.body.sprite.point('hand')).toEqual({ x: 9, y: 3 })
    // The same picture while nothing changes: draw() reads it every update.
    expect(h.body.sprite).toBe(h.body.sprite)
    expect(() => (h.body.x = NaN)).toThrow("An animation's x is a number")
    expect(() => inPhase('draw', () => (h.body.flipX = false))).toThrow('setting flipX during draw')
  })

  it('restart only when another sprite plays, and wait for one pass, or for the next update when replaced', () => {
    const log: string[] = []
    class Hero extends Actor {
      body = animation(sprite('hero'))
      create() {
        this.start(this.attack())
      }
      *attack(): Script {
        yield this.body.play(sprite('walk'))
        log.push(`done ${time.ticks}`)
        const w = this.body.play(sprite('hero'))
        this.body.play(sprite('walk'))
        yield w
        log.push(`replaced ${time.ticks}`)
      }
    }
    spawn(Hero)
    // 200 ms: 12 updates. It has played once at the start of the 13th.
    step(12)
    expect(log).toEqual([])
    step(1)
    expect(log).toEqual(['done 12'])
    step(1)
    expect(log).toEqual(['done 12', 'replaced 13'])
  })

  it('never miss a frame shorter than an update, and never jump when the speed changes', () => {
    loadGame({ sprites: [spriteData('quick', [5, 5, 5, 5, 200])] })
    const log: number[] = []
    class Hero extends Actor {
      body = animation(sprite('quick'))
      create() {
        this.start(this.step())
      }
      *step(): Script {
        yield this.body.shows(2)
        log.push(time.ticks)
      }
    }
    const h = spawn(Hero)
    // Frame 2 lasts 5 ms, from 10 ms: within the first update, found at the start of the second.
    step(1)
    expect(log).toEqual([])
    step(1)
    expect(log).toEqual([1])
    const before = h.body.frame
    h.body.speed = 0
    step(10)
    expect(h.body.frame).toBe(before)
    h.body.speed = 2
    expect(h.body.frame).toBe(before)
    expect(() => (h.body.speed = -1)).toThrow("An animation's speed is a number, 0 or more")
    expect(() => h.body.shows(5)).toThrow('quick has 5 frames, from 0')
  })

  it('play on their owner\'s clock: a frozen actor\'s hold their frame', async () => {
    class Menu extends Service {
      cursor = animation(sprite('walk'))
    }
    class Hero extends Actor {
      body = animation(sprite('walk'))
    }
    await play({ services: { menu: Menu } })
    const h = spawn(Hero)
    const m = use(Menu)
    game.frozen = true
    step(4)
    expect([h.body.frame, m.cursor.frame]).toEqual([0, 1])
    game.frozen = false
    step(3)
    expect(h.body.frame).toBe(1)
  })

  it('are drawn by their sprite, and a sprite alone shows its own frame, never playing', () => {
    const drawn: number[] = []
    class Hero extends Actor {
      body = animation(sprite('walk'))
      draw() {
        screen.sprite(this.body.sprite)
        drawn.push(this.body.sprite.frame)
      }
    }
    class Coin extends Actor {
      draw() {
        screen.sprite(sprite('walk'))
        drawn.push(-1)
      }
    }
    spawn(Hero)
    spawn(Coin)
    step(4)
    expect(drawn.slice(-2)).toEqual([1, -1])
    class Bad extends Actor {
      draw() {
        screen.sprite(this as never)
      }
    }
    spawn(Bad)
    // Drawing is recorded after each update: the error comes from the update.
    expect(() => step()).toThrow('screen.sprite() takes a sprite')
    expect(() => inPhase('top-level', () => animation(sprite('walk')))).toThrow('create an animation in a field or a method')
  })
})

describe('saves', () => {
  beforeEach(() => openSaves(new MemoryStore()))

  it('give back a copy of what was written, at once', () => {
    saves.write('slot1', { coins: 12, at: { x: 1, y: 2 }, opened: ['k3f9a2x1'] })
    const s = saves.read('slot1') as { coins: number }
    s.coins = 0
    expect(saves.read('slot1')).toEqual({ coins: 12, at: { x: 1, y: 2 }, opened: ['k3f9a2x1'] })
    expect(saves.list()).toEqual(['slot1'])
    saves.remove('slot1')
    expect(saves.read('slot1')).toBe(null)
  })

  it('take only what comes back the same from JSON', () => {
    class Hero extends Actor {}
    const h = spawn(Hero)
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(() => saves.write('a', { f: () => 1 })).toThrow('saves.write("a").f: a function cannot be saved')
    expect(() => saves.write('a', { n: undefined })).toThrow('undefined would not come back')
    expect(() => saves.write('a', [NaN])).toThrow('NaN would not come back')
    expect(() => saves.write('a', loop)).toThrow('it contains itself')
    expect(() => saves.write('a', new Date(0))).toThrow('a Date cannot be saved')
    expect(() => saves.write('a', { hero: h })).toThrow("save the actor's id, not the actor")
    expect(() => saves.write('a', 'x'.repeat(1024 * 1024 + 1))).toThrow('1 MB at most')
    expect(() => saves.write('', 1)).toThrow("A save's key is text, 1 to 64 characters")
    expect(() => inPhase('draw', () => saves.write('a', 1))).toThrow('during draw')
  })

  it('stay through a restart and a new Play, in their store', async () => {
    const store = new MemoryStore()
    await openSaves(store)
    saves.write('slot1', { coins: 3 })
    await Promise.resolve()
    expect(store.data.get('slot1')).toBe('{"coins":3}')
    loadGame()
    await openSaves(store)
    expect(allSaves()).toEqual({ slot1: { coins: 3 } })
  })

  it('are set and removed from outside the game too, held to the same rules', async () => {
    const store = new MemoryStore()
    await openSaves(store)
    await savesFromOutside.set('slot1', { coins: 3 })
    await savesFromOutside.set('slot2', [1])
    expect(saves.read('slot1')).toEqual({ coins: 3 })
    expect(() => savesFromOutside.set('slot3', { n: undefined })).toThrow('saves.set("slot3").n: undefined would not come back')
    expect(() => savesFromOutside.set('', 1)).toThrow("A save's key is text")
    await savesFromOutside.remove('slot1')
    expect([saves.list(), [...store.data.keys()]]).toEqual([['slot2'], ['slot2']])
    await savesFromOutside.clear()
    expect([saves.list(), store.data.size]).toEqual([[], 0])
  })
})

describe('randomness', () => {
  it('gives the same numbers from the same seed, and its state can be saved and set back', () => {
    seedRandom(42)
    const a = [random(), random(), random()]
    seedRandom(42)
    expect([random(), random(), random()]).toEqual(a)
    const state = random.state
    const next = random()
    random.state = state
    expect(random()).toBe(next)
    expect(() => (random.state = [1, 2, 3] as never)).toThrow('random.state is four whole numbers from 0 to 2^32 − 1.')
    expect(() => inPhase('draw', () => random())).toThrow('random() while drawing would change the game')
  })

  it('plays a game the same from the same seed', async () => {
    class Wanderer extends Actor {
      create() {
        this.start(this.go())
      }
      *go(): Script {
        for (;;) {
          this.move(random() * 2 - 1, random() * 2 - 1)
          yield wait()
        }
      }
    }
    const run = async () => {
      await play({ actors: { wanderer: Wanderer } }, { maps: [room([{ actor: 'wanderer', id: 'w0000001', x: 50, y: 50, values: {} }])] }, 99)
      step(30)
      return worldActors().map((a) => [a.x, a.y])
    }
    expect(await run()).toEqual(await run())
  })
})

describe('restart', () => {
  it('builds the world again from scratch, a fresh module included, and step counts across it', async () => {
    let imports = 0
    class Title extends Service {
      create() {
        this.start(this.go())
      }
      *go(): Script {
        yield wait(3)
        game.restart()
      }
    }
    const canvas = fakeCanvas(320, 176).canvas
    const r = new Runner(canvas, (e) => { throw e }, async (seed) => {
      imports++
      await playGame({}, async () => ({ services: { title: Title } }), seed)
    }, 5, { width: 320, height: 176 })
    await r.start()
    await r.step(5)
    expect(imports).toBe(2)
    // The restart happened in the third update; two more ran on the new game.
    expect(time.ticks).toBe(2)
    expect(r.seed).not.toBe(5)
    r.stop()
  })

  it('is refused outside a script and during the start', () => {
    expect(() => game.restart()).toThrow('game.restart() works in a script')
  })
})

describe('ids and links', () => {
  class Door extends Actor {
    open = false
  }
  class Lever extends Actor.with({ door: link(Door) }) {}

  it('find a placed actor by id, and read a link as its target, null once removed', async () => {
    await play({ actors: { door: Door, lever: Lever } }, {
      maps: [room([{ actor: 'door', id: 'p0q7m2c9', x: 8, y: 8, values: {} }, { actor: 'lever', id: 'lever001', x: 40, y: 8, values: { door: 'p0q7m2c9' } }])],
    })
    const lever = find(Lever)!
    const door = byId('p0q7m2c9', Door)!
    expect(lever.door).toBe(door)
    expect(lever.id).toBe('lever001')
    expect(spawn(Door).id).toBe(null)
    expect(() => byId('p0q7m2c9', Lever)).toThrow('that is door p0q7m2c9, no lever')
    door.remove()
    expect(lever.door).toBe(null)
    expect(byId('p0q7m2c9')).toBe(null)
  })

  it('stop the game on a placed actor without an id, two with the same, or a broken link', async () => {
    const mod = { actors: { door: Door, lever: Lever } }
    await expect(play(mod, { maps: [room([{ actor: 'door', x: 40, y: 96, values: {} }])] })).rejects.toThrow('maps/room.json: the door at (40, 96) has no id. Open the game in the editor once.')
    await expect(play(mod, { maps: [room([{ actor: 'door', id: 'aaaaaaaa', x: 1, y: 1, values: {} }, { actor: 'door', id: 'aaaaaaaa', x: 2, y: 2, values: {} }])] })).rejects.toThrow('have the same id, aaaaaaaa')
    await expect(play(mod, { maps: [room([{ actor: 'lever', id: 'aaaaaaaa', x: 1, y: 1, values: { door: 'gone0000' } }])] })).rejects.toThrow('the link "door" of lever aaaaaaaa leads to gone0000, and no placed actor has that id')
    await expect(play(mod, {
      maps: [room([{ actor: 'lever', id: 'aaaaaaaa', x: 1, y: 1, values: { door: 'bbbbbbbb' } }, { actor: 'lever', id: 'bbbbbbbb', x: 1, y: 1, values: {} }])],
    })).rejects.toThrow('leads to lever bbbbbbbb, which is no door')
  })

  it('read null in the editor\'s pictures', async () => {
    await play({ actors: { door: Door, lever: Lever } })
    const l = inPhase('picture', () => pictureActor(Lever, { door: 'p0q7m2c9' }))
    expect(inPhase('picture', () => (l as Lever).door)).toBe(null)
  })
})

describe('maps added', () => {
  class Door extends Actor.with({ to: place() }) {}
  class Lever extends Actor.with({ door: link(Door), far: link(Door) }) {
    made = 0
    create() {
      this.made = worldActors().length
    }
  }
  const mod = { actors: { door: Door, lever: Lever } }
  const data = (): GameData => ({
    maps: [
      room([
        { actor: 'door', id: 'door0001', x: 8, y: 8, values: { to: { map: 'room', x: 40, y: 24 } } },
        { actor: 'lever', id: 'lever001', x: 40, y: 8, values: { door: 'door0001', far: 'door0002' } },
      ]),
      room([{ actor: 'door', id: 'door0002', x: 8, y: 8, values: { to: { map: 'room', x: 0, y: 0 } } }], 'hall', 20),
    ],
  })

  it('put the map in a free place with its actors, named and ided by their number', async () => {
    await play(mod, data())
    const c = addMap('room')
    // Right of every map (40 cells), one cell apart; a map of its own.
    expect([c.name, c.x, c.y, c.width, c.height]).toEqual(['room#1', 41 * 16, 0, 320, 192])
    expect(map('room#1')).toEqual({ name: 'room#1', x: 656, y: 0, width: 320, height: 192 })
    const door = byId('door0001#1', Door)!
    const lever = byId('lever001#1', Lever)!
    expect([door.x, door.y, door.map]).toEqual([656 + 8, 8, 'room#1'])
    // Every actor of the map added is in the world before the first create() runs.
    expect(lever.made).toBe(worldActors().length)
    // Links and places into the map lead into the one added; the others stay.
    expect(lever.door).toBe(door)
    expect(lever.far).toBe(byId('door0002'))
    expect(door.to).toEqual({ map: 'room#1', x: 656 + 40, y: 24 })
    expect(byId('door0002#1')).toBe(null)
    const second = addMap('room')
    expect([second.name, second.x]).toEqual(['room#2', 656 + 320 + 16])
    expect(mapAt(second.x, 0)?.name).toBe('room#2')
  })

  it('are removed with the actors standing in them, and leave their place to the next', async () => {
    await play(mod, data())
    const first = addMap('room')
    const second = addMap('room')
    const visitor = spawn(Door, { x: first.x + 4, y: 4 })
    const lever = byId('lever001#1', Lever)!
    lever.place(10, 10)
    first.remove()
    expect(first.removed).toBe(true)
    expect([visitor.removed, byId('door0001#1'), lever.removed, second.removed]).toEqual([true, null, false, false])
    expect(mapAt(first.x, 0)).toBe(null)
    expect(() => map('room#1')).toThrow('No map named "room#1"')
    first.remove()
    // The third takes the first's place, with its own number.
    const third = addMap('room')
    expect([third.name, third.x]).toEqual(['room#3', first.x])
    expect(JSON.parse(worldText())).toEqual({ copies: [['room#2', 62, 0], ['room#3', 41, 0]], removed: [] })
  })

  it('are gone when the game starts again', async () => {
    await play(mod, data())
    addMap('room')
    await play(mod, data())
    expect(mapAt(656, 0)).toBe(null)
    expect(addMap('room').name).toBe('room#1')
  })

  it('are refused for no map of the files, and outside create() and scripts', async () => {
    await play(mod, data())
    expect(() => addMap('cave')).toThrow('addMap("cave"): there is no maps/cave.json.')
    addMap('room')
    expect(() => addMap('room#1')).toThrow('addMap("room#1"): a map is added as it is drawn, from its file: addMap("room").')
    expect(() => inPhase('draw', () => addMap('room'))).toThrow('addMap()')
  })

  it('are the map as drawn, its file\'s map removed or not', async () => {
    await play(mod, data())
    map('room').remove()
    const added = addMap('room')
    expect([added.name, byId('lever001#1', Lever)!.door]).toEqual(['room#1', byId('door0001#1')])
    expect(byId('door0001#1', Door)!.to).toEqual({ map: 'room#1', x: added.x + 40, y: 24 })
  })

  it('are shown on a guest as the host has them', async () => {
    await play(mod, data())
    addMap('room')
    addMap('room')
    map('hall').remove()
    const host = worldText()
    await play(mod, data())
    addMap('hall')
    showWorld(host, new Map())
    expect([mapAt(41 * 16, 0)?.name, mapAt(62 * 16, 0)?.name, mapAt(20 * 16, 0)]).toEqual(['room#1', 'room#2', null])
    showWorld('{"copies":[],"removed":[]}', new Map())
    expect([mapAt(41 * 16, 0), mapAt(20 * 16, 0)?.name]).toEqual([null, 'hall'])
  })
})

describe('frozen maps', () => {
  const log: string[] = []
  class Guard extends Actor {
    create() {
      log.push(`create ${this.id}`)
      this.start(this.pace())
    }
    *pace(): Script {
      for (;;) {
        yield wait()
        log.push(`${this.id} at ${time.ticks}`)
      }
    }
  }
  const data = (): GameData => {
    const pattern = room([{ actor: 'guard', id: 'guard001', x: 8, y: 8, values: {} }])
    pattern.frozen = true
    return { maps: [pattern, room([], 'hall', 20)] }
  }

  it('freeze the actors they placed, from the start: their create() runs, their scripts wait', async () => {
    log.length = 0
    await play({ actors: { guard: Guard } }, data())
    step(2)
    expect(log).toEqual(['create guard001'])
    expect([map('room').frozen, map('hall').frozen, byId('guard001')!.frozen]).toEqual([true, false, false])
    // A map added from it plays.
    log.length = 0
    addMap('room')
    step(1)
    expect(log).toEqual(['create guard001#1', 'guard001#1 at 2'])
    expect(map('room#1').frozen).toBe(false)
  })

  it('freeze their own actors wherever they walk, and nobody else', async () => {
    log.length = 0
    await play({ actors: { guard: Guard } }, data())
    const guard = byId('guard001')!
    guard.place(20 * 16 + 8, 8)
    const visitor = spawn(Guard, { x: 8, y: 8 })
    log.length = 0
    step(1)
    // The guard walked into the hall and stays frozen; the one spawned in the room runs.
    expect(log).toEqual(['null at 0'])
    // Woken up: it runs where it stands, and its own freeze stays its own.
    map('room').frozen = false
    step(1)
    expect(log).toEqual(['null at 0', 'guard001 at 1', 'null at 1'])
    guard.frozen = true
    map('room').frozen = true
    map('room').frozen = false
    step(1)
    expect(log.slice(3)).toEqual(['null at 2'])
    expect(visitor.frozen).toBe(false)
  })

  it('are true or false, set in create() and scripts, on a map of the world', async () => {
    await play({ actors: { guard: Guard } }, data())
    expect(() => {
      map('hall').frozen = 'yes' as never
    }).toThrow('map("hall").frozen = yes: it is true or false.')
    expect(() =>
      inPhase('draw', () => {
        map('hall').frozen = true
      }),
    ).toThrow('setting frozen')
    const hall = map('hall')
    hall.remove()
    expect(() => {
      hall.frozen = true
    }).toThrow('map("hall").frozen: the map was removed.')
    expect(hall.frozen).toBe(false)
  })
})

describe('maps removed', () => {
  class Door extends Actor {}
  const data = (): GameData => ({ maps: [room([{ actor: 'door', id: 'door0001', x: 8, y: 8, values: {} }]), room([], 'hall', 20)] })

  it('go with the actors standing in them, until the game starts again', async () => {
    await play({ actors: { door: Door } }, data())
    const door = byId('door0001')!
    const visitor = spawn(Door, { x: 20 * 16 + 4, y: 4 })
    const room1 = map('room')
    room1.remove()
    expect([room1.removed, door.removed, visitor.removed, mapAt(8, 8), map('hall').removed]).toEqual([true, true, false, null, false])
    expect(() => map('room')).toThrow('No map named "room"')
    expect(JSON.parse(worldText())).toEqual({ copies: [], removed: ['room'] })
    room1.remove()
    expect(() => inPhase('draw', () => map('hall').remove())).toThrow('remove()')
    await play({ actors: { door: Door } }, data())
    expect([mapAt(8, 8)?.name, byId('door0001')?.removed]).toEqual(['room', false])
  })
})

describe('changing tiles', () => {
  class Dot extends Actor.with({ box: { x: -2, y: -2, width: 4, height: 4 } }) {}
  // farm: a 4-column sheet (64 px wide): (0, 0) grass, (1, 0) a rock (a wall), (0, 1) a roof;
  // a torch of (2, 0) and (3, 0). water: a Lines autotile.
  const farm: TilesetData = {
    name: 'farm', sheet: { width: 64, height: 32 } as unknown as CanvasImageSource,
    boxes: [{ column: 1, row: 0, tag: 0, x: 0, y: 0, width: 16, height: 16 }],
    layers: [{ column: 0, row: 1, layer: 'roofs' }],
    animations: [{ name: 'torch', frames: [{ column: 2, row: 0 }, { column: 3, row: 0 }], fps: 4 }],
  }
  const water: TilesetData = { name: 'water', sheet: { height: 64 } as unknown as CanvasImageSource, format: 'lines' }
  const data = (): GameData => {
    const m = room([])
    m.tilesets = ['farm']
    m.planes[0].fill(tileCode(0, 0, 0))
    return { settings: { ...DEFAULT_SETTINGS, layers: ['main', 'roofs'], defaultLayer: 'main' }, tilesets: [farm, water], maps: [m, room([], 'hall', 20)] }
  }

  it('puts a tile on its layer, leaving the others; reads and empties a layer', async () => {
    const d = data()
    await play({ actors: { dot: Dot } }, d)
    expect(tileAt(8, 8, 'main')).toEqual({ tileset: 'farm', col: 0, row: 0, turn: 0 })
    expect(tileAt(8, 8, 'roofs')).toBe(null)
    setTile(8, 8, { tileset: 'farm', col: 0, row: 1 })
    expect([tileAt(8, 8, 'main'), tileAt(8, 8, 'roofs')]).toEqual([{ tileset: 'farm', col: 0, row: 0, turn: 0 }, { tileset: 'farm', col: 0, row: 1, turn: 0 }])
    setTile(8, 8, { tileset: 'farm', col: 2, row: 1, turn: 5 })
    expect(tileAt(15, 15, 'main')).toEqual({ tileset: 'farm', col: 2, row: 1, turn: 5 })
    clearTile(8, 8, 'roofs')
    expect([tileAt(8, 8, 'roofs'), tileAt(8, 8, 'main')?.tileset]).toEqual([null, 'farm'])
    // An animation, an autotile of a tileset the map had not.
    setTile(24, 8, { tileset: 'farm', animation: 'torch' })
    setTile(40, 8, { tileset: 'water' })
    expect([tileAt(24, 8, 'main'), tileAt(40, 8, 'main')]).toEqual([{ tileset: 'farm', animation: 'torch', turn: 0 }, { tileset: 'water' }])
    // Outside every map, nothing to read.
    expect(tileAt(-8, 8, 'main')).toBe(null)
    // What the editor handed the game never changes.
    expect([d.maps![0].planes[0][0], d.maps![0].tilesets]).toEqual([tileCode(0, 0, 0), ['farm']])
  })

  it('makes a cell a wall, or no longer one, from the next move', async () => {
    await play({ actors: { dot: Dot } }, data())
    const dot = spawn(Dot, { x: 8, y: 8 })
    setTile(24, 8, { tileset: 'farm', col: 1, row: 0 })
    expect(dot.move(16, 0)).toBe(false)
    setTile(24, 8, { tileset: 'farm', col: 0, row: 0 })
    expect(dot.move(16, 0)).toBe(true)
  })

  it('refuses what is no tile, outside every map, and outside create() and scripts', async () => {
    await play({ actors: { dot: Dot } }, data())
    expect(() => setTile(-8, 8, { tileset: 'farm', col: 0, row: 0 })).toThrow('setTile(-8, 8): there is no map there')
    expect(() => setTile(8, 8, { tileset: 'barn', col: 0, row: 0 })).toThrow("setTile(8, 8, { tileset: 'barn', … }): there is no tiles/barn.png (the tilesets: farm, water).")
    expect(() => setTile(8, 8, { tileset: 'farm', col: 4, row: 0 })).toThrow('farm has no tile at column 4, row 0 (columns 0 to 3, rows 0 to 1)')
    expect(() => setTile(8, 8, { tileset: 'farm', col: 0, row: 2 })).toThrow('farm has no tile at column 0, row 2')
    expect(() => setTile(8, 8, { tileset: 'farm', animation: 'fire' })).toThrow('farm has no animation "fire" (its animations: torch)')
    expect(() => setTile(8, 8, { tileset: 'farm' })).toThrow('farm is no autotile')
    expect(() => setTile(8, 8, { tileset: 'farm', col: 0, row: 0, turn: 8 })).toThrow('turn is 0 to 7')
    expect(() => clearTile(8, 8, 'sky' as never)).toThrow('there is no layer "sky"')
    expect(() => inPhase('draw', () => setTile(8, 8, { tileset: 'farm', col: 0, row: 0 }))).toThrow('setTile()')
    expect(() => inPhase('draw', () => clearTile(8, 8, 'main'))).toThrow('clearTile()')
    expect(inPhase('draw', () => tileAt(8, 8, 'main'))?.tileset).toBe('farm')
  })

  it('are not in a map added: it is the map as drawn, and changes on its own', async () => {
    await play({ actors: { dot: Dot } }, data())
    setTile(8, 8, { tileset: 'water' })
    const added = addMap('room')
    expect(tileAt(added.x + 8, 8, 'main')).toEqual({ tileset: 'farm', col: 0, row: 0, turn: 0 })
    setTile(added.x + 40, 8, { tileset: 'farm', col: 2, row: 0 })
    expect([tileAt(8, 8, 'main'), tileAt(40, 8, 'main')]).toEqual([{ tileset: 'water' }, { tileset: 'farm', col: 0, row: 0, turn: 0 }])
    // Another one has neither's.
    const again = addMap('room')
    expect([tileAt(again.x + 8, 8, 'main'), tileAt(again.x + 40, 8, 'main')]).toEqual([{ tileset: 'farm', col: 0, row: 0, turn: 0 }, { tileset: 'farm', col: 0, row: 0, turn: 0 }])
    // A restart has the files' tiles.
    await play({ actors: { dot: Dot } }, data())
    expect(tileAt(8, 8, 'main')).toEqual({ tileset: 'farm', col: 0, row: 0, turn: 0 })
  })

  it('are shown on a guest as the host has them, where it sees', async () => {
    await play({ actors: { dot: Dot } }, data())
    const seen = (cells = new Map<string, string>()) => {
      editedCells(0, 0, 4000, 400, cells)
      return cells
    }
    expect(seen().size).toBe(0)
    setTile(8, 8, { tileset: 'water' })
    const copy = addMap('room')
    setTile(copy.x + 24, 8, { tileset: 'farm', col: 0, row: 1 })
    const world = worldText()
    const cells = seen()
    expect([...cells.keys()]).toEqual(['room 0', 'room#1 1'])
    // Only what a camera sees, and a cell around it.
    const near = new Map<string, string>()
    editedCells(32, 32, 64, 64, near)
    expect(near.size).toBe(0)
    // The guest: its maps as the files have them, then the host's.
    await play({ actors: { dot: Dot } }, data())
    showWorld(world, cells)
    expect([tileAt(8, 8, 'main'), tileAt(copy.x + 24, 8, 'roofs'), tileAt(copy.x + 8, 8, 'main')]).toEqual([{ tileset: 'water' }, { tileset: 'farm', col: 0, row: 1, turn: 0 }, { tileset: 'farm', col: 0, row: 0, turn: 0 }])
    // A cell no longer sent is as its file has it.
    showWorld(world, new Map([...cells].filter(([k]) => k !== 'room 0')))
    expect(tileAt(8, 8, 'main')).toEqual({ tileset: 'farm', col: 0, row: 0, turn: 0 })
  })
})

describe('the camera', () => {
  it('says which map it is in, and when it moves into another', async () => {
    const log: (string | null)[] = []
    class Hero extends Actor {
      create() {
        camera.follow(this)
        this.start(this.watch())
      }
      *watch(): Script {
        for (;;) {
          yield camera.moved
          log.push(camera.map)
        }
      }
    }
    await play({ actors: { hero: Hero } }, {
      settings: { ...DEFAULT_SETTINGS, columns: 20, rows: 12, tileSize: 16 },
      maps: [room([{ actor: 'hero', id: 'hero0001', x: 8, y: 8, values: {} }], 'a', 0), room([], 'b', 20)],
    })
    expect(camera.map).toBe('a')
    step()
    find(Hero)!.place(400, 8)
    step()
    expect(log).toEqual([])
    step()
    expect(log).toEqual(['b'])
    expect(find(Hero)!.map).toBe('b')
  })
})

describe('module top level', () => {
  it('cannot change the world', () => {
    class Hero extends Actor {}
    expect(() => inPhase('top-level', () => spawn(Hero))).toThrow('spawn() at the top of a file: do it in a service\'s create() or a script.')
  })
})

describe('a whole start', () => {
  it('builds services, creates them, then places actors', async () => {
    const log: string[] = []
    class Boot extends Service {
      create() {
        log.push(`service sees ${worldActors().length} actors`)
      }
    }
    class Hero extends Actor {
      create() {
        log.push(`hero sees ${serviceNamed('boot') ? 'boot' : 'nothing'}`)
      }
    }
    loadGame({ maps: [room([{ actor: 'hero', id: 'hero0001', x: 8, y: 8, values: {} }])] })
    registerServices({ boot: Boot })
    registerActors({ hero: Hero })
    startGame()
    expect(log).toEqual(['service sees 0 actors', 'hero sees boot'])
  })
})
