// Players: joining and leaving, each player's input, camera, screen, sounds and music.

import { DEFAULT_SETTINGS } from '../runtime/game'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { playGame, updateGame, type GameData, type GameModule } from '../runtime/engine'
import { FONT_COLUMNS, FONT_ROWS } from '../runtime/fonts'
import { forceInput, sampleInput } from '../runtime/input'
import { inPhase } from '../runtime/phase'
import { pickLanguage, readLanguages } from '../runtime/language'
import { addPlayer, joined, left, players, removePlayer, resetSeats, setLocalPlayer, type Player } from '../runtime/players'
import { pictureOf } from '../runtime/pictures'
import { heardBy, heardLog, loopsBy, placeFor } from '../runtime/sound/hearing'
import { song } from '../runtime/sound/music'
import { heardGain } from '../runtime/sound/audio'
import { emptySound } from '../runtime/sound/sfx'
import { hearLoops, loopsAt, quietSounds, sound, stopSounds, type Loop } from '../runtime/sound/sounds'
import { screen, type Call } from '../runtime/screen'
import { Service, use } from '../runtime/services'
import { waitingScripts, type Script } from '../runtime/scripts'
import { camera } from '../runtime/camera'
import { Actor, spawn } from '../runtime/world'
import type { MapData } from '../runtime/maps'

const songData = { tempo: 120, time: '4/4' as const, instruments: [] }
const beep = () => {
  const s = emptySound()
  s.instruments = [{ instrument: 'soft', pitch: [12] }]
  return s
}
const font = { name: 'm5x7', sheet: {} as CanvasImageSource, width: 8 * FONT_COLUMNS, height: 8 * FONT_ROWS, ink: (x: number) => x % 8 < 4 }
/** Two maps side by side, 20 × 10 tiles each: a screen each. */
const room = (name: string, x: number): MapData => ({ name, x, y: 0, width: 20, height: 10, tilesets: [], planes: [new Uint32Array(200)], actors: [], sprites: [] })
const data: GameData = {
  settings: { ...DEFAULT_SETTINGS, columns: 20, rows: 10, tileSize: 16 },
  songs: [{ name: 'forest', song: songData }, { name: 'boss', song: songData }],
  sounds: [{ name: 'beep', sound: beep() }, { name: 'creak', sound: beep() }],
  fonts: [font],
  maps: [room('town', 0), room('forest', 20)],
  texts: { languages: ['en', 'sv'], sections: [{ title: 'Talk', names: ['hello'] }], texts: { hello: { en: 'Hello', sv: 'Hej' } }, about: {} },
}
const none = () => ({ buttons: [] })

beforeEach(() => resetSeats())

/** Starts a game made of these classes. */
async function play(mod: GameModule) {
  await playGame(data, async () => mod, 1)
}

/** Updates the game `n` times, each player holding the buttons given for them. */
function step(n = 1, buttons: Record<number, string[]> = {}) {
  for (let i = 0; i < n; i++) {
    for (const [k, b] of Object.entries(buttons)) forceInput({ buttons: b as never }, players.find((p) => p.number === Number(k))!.input)
    sampleInput()
    updateGame()
  }
  for (const p of players) forceInput(null, p.input)
}

/** The texts a list of calls writes. */
const texts = (calls: readonly Call[]) => calls.flatMap((c) => (c.op === 'text' ? [c.text] : []))

describe('the language a player reads', () => {
  const picks = (theirs: string[], ...offered: string[]) => pickLanguage(theirs, offered)

  it('is the one that fits their device best, the first offered when none does', () => {
    expect(picks(['sv-SE', 'en'], 'en', 'sv')).toBe('sv')
    expect(picks(['fi', 'sv'], 'en', 'sv')).toBe('sv')
    expect(picks(['fi'], 'en', 'sv')).toBe('en')
    expect(picks([], 'en', 'sv')).toBe('en')
    expect(picks(['pt-BR'], 'en', 'pt-PT', 'pt-BR')).toBe('pt-BR')
    expect(picks(['pt-BR'], 'en', 'pt-PT')).toBe('pt-PT')
    expect(picks(['zh-TW'], 'zh-Hans', 'zh-Hant')).toBe('zh-Hant')
    expect(picks(['zh-CN'], 'zh-Hant', 'zh')).toBe('zh')
    expect(picks(['nb-NO'], 'en', 'no')).toBe('no')
  })

  it('refuses what is no language', () => {
    expect(readLanguages(['sv-SE', 5, 'x'.repeat(50), 'en_US', 'en'])).toEqual(['sv-SE', 'en'])
    expect(readLanguages('sv')).toEqual([])
    expect(readLanguages(Array(50).fill('en')).length).toBe(10)
  })

  it('is each player\'s own in ui(), and stays across a new start', async () => {
    class Game extends Service {
      ui() {
        screen.text(screen.viewer.text('hello'), 0, 0, '#fff')
      }
    }
    const said = (p: Player) => texts(pictureOf(p)!.ui)
    setLocalPlayer('me', ['sv-SE'])
    await play({ services: { game: Game } })
    addPlayer('a', none, ['en-GB'])
    step(1)
    expect(players.map(said)).toEqual([['Hej'], ['Hello']])
    players[1].readsNow(['sv'])
    step(1)
    expect(said(players[1])).toEqual(['Hej'])
    await play({ services: { game: Game } })
    step(1)
    expect(players.map(said)).toEqual([['Hej'], ['Hej']])
    setLocalPlayer('local', [])
    expect(() => inPhase('render', () => players[0].language)).toThrow('render.ts')
  })
})

describe('joining and leaving', () => {
  it('gives each player to the game once, at the next update: the one at this machine first, the others numbered from 2', async () => {
    const seen: number[] = []
    class Game extends Service {
      create() {
        this.start(this.welcome())
      }
      *welcome(): Script {
        for (;;) {
          const p = yield* joined()
          seen.push(p.number)
        }
      }
    }
    await play({ services: { game: Game } })
    expect(players.map((p) => p.number)).toEqual([1])
    addPlayer('a', none)
    addPlayer('b', none)
    expect(players.map((p) => p.number)).toEqual([1, 2, 3])
    expect(seen).toEqual([])
    step(1)
    expect(seen).toEqual([1])
    step(1)
    expect(seen).toEqual([1, 2])
    step(1)
    expect(seen).toEqual([1, 2, 3])
    expect(waitingScripts()).toEqual([{ by: 'service game', waiting: 'joined' }])
  })

  it('takes the smallest free number, at most 8 players', async () => {
    await play({})
    for (let i = 0; i < 7; i++) addPlayer(`p${i}`, none)
    expect(() => addPlayer('ninth', none)).toThrow('The game is full: 8 players at most.')
    removePlayer(4)
    expect(addPlayer('back', none).number).toBe(4)
    expect(() => removePlayer(1)).toThrow('Player 1 is the machine running the game')
  })

  it('says who left, unless the game never heard of them', async () => {
    const log: string[] = []
    class Game extends Service {
      create() {
        this.start(this.welcome())
        this.start(this.watch())
      }
      *welcome(): Script {
        for (;;) log.push(`joined ${(yield* joined()).id}`)
      }
      *watch(): Script {
        for (;;) log.push(`left ${(yield* left()).id}`)
      }
    }
    await play({ services: { game: Game } })
    addPlayer('a', none)
    removePlayer(2)
    step(2)
    expect(log).toEqual(['joined local'])
    const b = addPlayer('b', none)
    step(1)
    removePlayer(b.number)
    step(1)
    expect(log).toEqual(['joined local', 'joined b', 'left b'])
    expect(players.map((p) => p.number)).toEqual([1])
  })

  it('keeps the players online across a new start: everyone joins again, in number order', async () => {
    await play({})
    addPlayer('a', none)
    addPlayer('b', none)
    const seen: string[] = []
    class Game extends Service {
      create() {
        this.start(this.welcome())
      }
      *welcome(): Script {
        for (;;) seen.push((yield* joined()).id)
      }
    }
    await play({ services: { game: Game } })
    step(3)
    expect(seen).toEqual(['local', 'a', 'b'])
    expect(players.map((p) => p.id)).toEqual(['local', 'a', 'b'])
  })
})

describe('each player', () => {
  it('has their own buttons and presses', async () => {
    const log: string[] = []
    class Game extends Service {
      *waitFor(p: Player): Script {
        yield p.press('south')
        log.push(`pressed ${p.number}`)
      }
    }
    await play({ services: { game: Game } })
    const two = addPlayer('a', none)
    const g = use(Game)
    g.start(g.waitFor(two))
    expect(waitingScripts()).toEqual([{ by: 'service game', waiting: 'press south (player 2)' }])
    step(1, { 1: ['south'] })
    expect(log).toEqual([])
    step(1, { 2: ['right', 'south'] })
    expect(log).toEqual(['pressed 2'])
    step(1, { 2: ['right'] })
    expect([two.input.x, players[0].input.x]).toEqual([1, 0])
    // Player 1's input is `input`, their camera `camera`.
    expect(players[0].camera).toBe(camera)
  })

  it('sees what their camera shows, their own ui(), and an actor drawn for them', async () => {
    class Dot extends Actor {
      draw() {
        screen.rect(0, 0, 1, 1, '#fff')
      }
    }
    class Marker extends Actor {
      owner: Player | null = null
      draw() {
        if (screen.viewer === this.owner) screen.text('you', 0, -8, '#fff')
      }
    }
    class Game extends Service {
      ui() {
        screen.text(`P${screen.viewer.number}`, 0, 0, '#fff')
      }
    }
    await play({ services: { game: Game } })
    const two = addPlayer('a', none)
    spawn(Dot, { x: 10, y: 10 })
    spawn(Dot, { x: 500, y: 10 })
    const m = spawn(Marker, { x: 20, y: 20 })
    m.owner = two
    two.camera.x = 400
    two.camera.y = 0
    step(1)
    const mine = pictureOf(players[0])!
    const theirs = pictureOf(two)!
    expect(mine.actors.map((d) => d.x)).toEqual([10, 20])
    expect(theirs.actors.map((d) => d.x)).toEqual([500])
    expect([texts(mine.ui), texts(theirs.ui)]).toEqual([['P1'], ['P2']])
    // The marker is drawn for player 2 only: once player 2's camera sees it.
    two.camera.x = 0
    step(1)
    const marks = (p: Player) => pictureOf(p)!.actors.flatMap((d) => texts(d.calls))
    expect([marks(players[0]), marks(two)]).toEqual([[], ['you']])
  })

  it('reads screen.viewer only while drawing', async () => {
    await play({})
    expect(() => screen.viewer).toThrow('screen.viewer is read in draw() and ui()')
  })
})

describe('sounds', () => {
  it('are heard from each player\'s camera: full on screen, fading half a screen beyond, placed left or right', async () => {
    await play({})
    const p = players[0]
    // The screen is 320 × 160: its middle at (160, 80).
    expect(placeFor(p, null)).toEqual({ volume: 1, pan: 0 })
    expect(placeFor(p, { x: 160, y: 80 })).toEqual({ volume: 1, pan: 0 })
    expect(placeFor(p, { x: 0, y: 80 })).toEqual({ volume: 1, pan: -0.6 })
    expect(placeFor(p, { x: 320 + 80, y: 80 }).volume).toBeCloseTo(0.5)
    expect(placeFor(p, { x: 320 + 160, y: 80 }).volume).toBe(0)
    expect(placeFor(p, { x: 160, y: 160 + 40 })).toEqual({ volume: 0.5, pan: 0 })
  })

  it('go to everyone, to one player, or nobody in another map', async () => {
    class Hero extends Actor {}
    class Game extends Service {}
    await play({ services: { game: Game } })
    const two = addPlayer('a', none)
    const hero = spawn(Hero, { x: 40, y: 40 })
    const other = spawn(Hero, { x: 340, y: 40 })
    camera.follow(hero)
    two.camera.follow(other)
    step(1)
    const s = sound('beep')
    const heard = () => [heardBy(players[0]).map((h) => h.sound.name), heardBy(two).map((h) => h.sound.name)]
    inPhase('update', () => s.play())
    step(1)
    expect(heard()).toEqual([['beep'], ['beep']])
    inPhase('update', () => two.play(s))
    step(1)
    expect(heard()).toEqual([[], ['beep']])
    // Played in the town: player 2, in the forest, does not hear it.
    inPhase('update', () => s.play(hero))
    step(1)
    expect(heard()).toEqual([['beep'], []])
  })

  it('follow what they were played at while they ring, and no longer', async () => {
    await play({})
    const p = players[0]
    const hero = spawn(Actor, { x: 160, y: 80 })
    const s = sound('beep')
    // Half a second: 30 updates (this game has no instrument to draw it with).
    vi.spyOn(s, 'seconds', 'get').mockReturnValue(0.5)
    const heard = () => heardBy(p).map((h) => [h.volume, h.pan, h.start])
    inPhase('update', () => s.play(hero))
    step(1)
    expect(heard()).toEqual([[1, 0, true]])
    // Nothing to say while it stays where it is.
    step(1)
    expect(heard()).toEqual([])
    inPhase('update', () => hero.place(320, 80))
    step(1)
    expect(heard()).toEqual([[1, 0.6, false]])
    // Played again: heard once, as a start.
    inPhase('update', () => {
      hero.place(0, 80)
      s.play(hero)
      s.play(hero)
    })
    step(1)
    expect(heard()).toEqual([[1, -0.6, true]])
    step(28)
    inPhase('update', () => hero.place(160, 80))
    step(1)
    expect(heard()).toEqual([[1, 0, false]])
    step(2)
    inPhase('update', () => hero.place(320, 80))
    step(1)
    expect(heard()).toEqual([])
  })

  it('are listed per player while a script drives the game', async () => {
    await play({})
    const two = addPlayer('a', none)
    quietSounds(true)
    inPhase('update', () => sound('beep').play())
    step(1)
    quietSounds(false)
    expect([heardLog(1), heardLog(two.number), heardLog(1)]).toEqual([['beep'], ['beep'], []])
  })

  it('are played only where the game may change', async () => {
    await play({})
    expect(() => inPhase('draw', () => sound('beep').play())).toThrow('play() during draw')
    expect(() => sound('beep').play(3 as never)).toThrow('play() takes an actor or a point { x, y }, or nothing.')
  })
})

describe('loops', () => {
  class Fire extends Actor {
    fire!: Loop
    create() {
      this.fire = sound('beep').loop(this)
    }
  }

  it('are heard from the actor, as it moves, until they are stopped or it is removed', async () => {
    await play({})
    const p = players[0]
    const fire = spawn(Fire, { x: 160, y: 80 })
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, 0]])
    // A state: heard again after every update, and by who joins later.
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, 0]])
    const two = addPlayer('a', none)
    step(1)
    expect(loopsBy(two)).toEqual([['beep', 1, 0]])
    inPhase('update', () => fire.place(0, 80))
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, -0.6]])
    inPhase('update', () => fire.fire.stop())
    step(1)
    expect(loopsBy(p)).toEqual([])
    const again = inPhase('update', () => sound('beep').loop(fire))
    // Stopped already: it does not stop the one that started there since.
    inPhase('update', () => fire.fire.stop())
    step(1)
    expect(loopsBy(p).length).toBe(1)
    inPhase('update', () => fire.remove())
    step(1)
    expect(loopsBy(p)).toEqual([])
    inPhase('update', () => again.stop())
    // Started at an actor already gone (a finally block): nothing rings.
    inPhase('update', () => sound('beep').loop(fire))
    step(1)
    expect(loopsBy(p)).toEqual([])
  })

  it('go on while frozen, are not heard from another map, and end with the game', async () => {
    await play({})
    const p = players[0]
    const hero = spawn(Actor, { x: 40, y: 40 })
    inPhase('update', () => camera.follow(hero))
    const fire = spawn(Fire, { x: 300, y: 80 })
    inPhase('update', () => (fire.frozen = true))
    step(2)
    expect(loopsBy(p).length).toBe(1)
    inPhase('update', () => fire.place(330, 80))
    step(1)
    expect(loopsBy(p)).toEqual([])
    inPhase('update', () => fire.place(300, 80))
    await play({})
    step(1)
    expect(loopsBy(players[0])).toEqual([])
  })

  it('of the same sound are one, as loud as the loudest, placed among them', async () => {
    await play({})
    const p = players[0]
    spawn(Fire, { x: 0, y: 80 })
    const right = spawn(Fire, { x: 320, y: 80 })
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, 0]])
    // Beyond the screen, half as loud: it counts for half.
    inPhase('update', () => right.place(160, 200))
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, -0.4]])
  })

  it('are a player\'s own too, centered, beside the plays of the same sound', async () => {
    await play({})
    const two = addPlayer('a', none)
    inPhase('update', () => {
      two.loop(sound('beep'))
      sound('beep').play()
    })
    step(1)
    expect([loopsBy(players[0]), loopsBy(two)]).toEqual([[], [['beep', 1, 0]]])
    expect(heardBy(two).map((h) => h.start)).toEqual([true])
  })

  it('are listed once while a script drives the game', async () => {
    await play({})
    quietSounds(true)
    spawn(Fire, { x: 160, y: 80 })
    step(3)
    quietSounds(false)
    expect(heardLog(1)).toEqual(['beep'])
  })

  it('are as many as an actor needs, one of each sound', async () => {
    await play({})
    const p = players[0]
    const boat = spawn(Actor, { x: 160, y: 80 })
    const [motor, creak] = inPhase('update', () => [sound('beep').loop(boat), sound('creak').loop(boat)])
    // At every update, say: the same loop, not one more.
    expect(inPhase('update', () => sound('beep').loop(boat))).toBe(motor)
    expect(loopsAt(boat)).toEqual(['beep', 'creak'])
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, 0], ['creak', 1, 0]])
    inPhase('update', () => motor.stop())
    step(1)
    expect(loopsBy(p)).toEqual([['creak', 1, 0]])
    inPhase('update', () => boat.remove())
    step(1)
    expect([loopsBy(p), loopsAt(boat)]).toEqual([[], []])
    inPhase('update', () => creak.stop())
  })

  it('are everywhere or at a point, until they are stopped', async () => {
    await play({})
    const p = players[0]
    const wind = inPhase('update', () => sound('beep').loop())
    const fall = inPhase('update', () => sound('creak').loop({ x: 0, y: 80 }))
    expect(inPhase('update', () => sound('creak').loop({ x: 0, y: 80 }))).toBe(fall)
    step(1)
    expect(loopsBy(p)).toEqual([['beep', 1, 0], ['creak', 1, -0.6]])
    inPhase('update', () => {
      wind.stop()
      fall.stop()
    })
    step(1)
    expect(loopsBy(p)).toEqual([])
  })

  it('end with the player who hears them', async () => {
    await play({})
    const two = addPlayer('a', none)
    inPhase('update', () => two.loop(sound('beep')))
    removePlayer(two.number)
    step(1)
    expect(loopsAt(two)).toEqual([])
  })

  it('start and stop only where the game may change', async () => {
    await play({})
    const fire = spawn(Fire)
    expect(() => inPhase('draw', () => sound('beep').loop(fire))).toThrow('loop() during draw')
    expect(() => inPhase('draw', () => players[0].loop(sound('beep')))).toThrow('loop() during draw')
    expect(() => inPhase('draw', () => fire.fire.stop())).toThrow('stop() during draw')
    expect(() => sound('beep').loop(3 as never)).toThrow('beep.loop(3): loop() takes an actor or a point { x, y }, or nothing.')
  })

  it('play on this machine until they are not in the list, a pause included', async () => {
    await play({})
    const s = sound('beep')
    const loop = vi.spyOn(s, 'hearLoop').mockImplementation(() => {})
    const end = vi.spyOn(s, 'endLoop')
    hearLoops([['beep', 1, 0]])
    hearLoops([['beep', 0.5, 0]])
    expect(loop.mock.calls).toEqual([[1, 0], [0.5, 0]])
    expect(end).not.toHaveBeenCalled()
    hearLoops([])
    expect(end).toHaveBeenCalledTimes(1)
    hearLoops([['beep', 1, 0]])
    stopSounds()
    expect(end).toHaveBeenCalledTimes(2)
    // The next update after the pause says it again.
    hearLoops([['beep', 1, 0]])
    expect(loop).toHaveBeenCalledTimes(4)
    vi.restoreAllMocks()
    stopSounds()
  })
})

describe('music', () => {
  it('is each player\'s own, a song or null', async () => {
    await play({})
    const two = addPlayer('a', none)
    inPhase('update', () => {
      players[0].music = song('forest')
      two.music = song('boss')
    })
    expect([players[0].music?.name, two.music?.name]).toEqual(['forest', 'boss'])
    expect(() => song('cave')).toThrow('No song named "cave" in songs/ (there are: forest, boss).')
    expect(() => inPhase('draw', () => (two.music = null))).toThrow('setting music during draw')
    expect(() => inPhase('update', () => (two.music = 'forest' as never))).toThrow("a song, song('forest'), or null")
  })
})

describe('volume', () => {
  it('is each player\'s own, all, music and sounds, from 0 to 1, at 1 in a fresh game', async () => {
    await play({})
    const two = addPlayer('a', none)
    expect([players[0].volume.all, players[0].volume.music, players[0].volume.sounds]).toEqual([1, 1, 1])
    inPhase('update', () => {
      players[0].volume.music = 0.5
      two.volume.sounds = 0
    })
    expect([players[0].volume.music, players[0].volume.sounds, two.volume.music, two.volume.sounds]).toEqual([0.5, 1, 1, 0])
    expect(() => inPhase('draw', () => (two.volume.all = 0.3))).toThrow('setting volume during draw')
    expect(() => inPhase('update', () => (two.volume.all = 2))).toThrow('player.volume.all = 2: a number from 0 (silent) to 1 (as made).')
    expect(() => inPhase('update', () => (two.volume.music = NaN))).toThrow('player.volume.music = NaN')
    expect(() => inPhase('update', () => (two.volume.sounds = '1' as never))).toThrow('player.volume.sounds = 1')
    // Not remembered: a fresh game starts at 1.
    await play({})
    expect(players[0].volume.music).toBe(1)
  })

  it('is heard in even steps: 0.5 is 20 dB under 1, 0 is silence', () => {
    expect(heardGain(1)).toBe(1)
    expect(20 * Math.log10(heardGain(0.5))).toBeCloseTo(-20)
    expect(20 * Math.log10(heardGain(0.1))).toBeCloseTo(-36)
    expect(heardGain(0)).toBe(0)
  })
})
