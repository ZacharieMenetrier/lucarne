// log(): who logged and when (runtime/log.ts), and Play's rows (editor/src/play/log.ts).

import { afterEach, describe, expect, it } from 'vitest'
import { LOG_ROWS, PlayLog, logText, plainRow } from '../editor/src/play/log'
import { loadGame, startGame, updateGame } from '../runtime/engine'
import { keepLog, log } from '../runtime/log'
import { setMaps } from '../runtime/maps'
import { players } from '../runtime/players'
import { until, wait, type Script } from '../runtime/scripts'
import { Service, registerServices } from '../runtime/services'
import { number } from '../runtime/values'
import { Actor, registerActors } from '../runtime/world'

afterEach(() => keepLog(null))

const at = (line: number, col = 1) => `Error\n    at log (http://localhost/runtime/log.ts:9:9)\n    at Hero.go (blob:http://localhost/abc:${line}:${col})\n    at run (blob:http://localhost/abc:99:1)`

/** A hero that logs from each place its code runs. */
function playHero() {
  loadGame({})
  class Hero extends Actor.with({ health: number(3) }) {
    create() {
      log('create')
      this.start(this.live())
    }
    *live(): Script {
      yield wait()
      log('script', this)
      yield until(() => {
        log('until')
        return true
      })
    }
    draw() {
      log('draw')
    }
  }
  class Game extends Service {
    ui() {
      log('ui')
    }
  }
  registerActors({ hero: Hero })
  registerServices({ game: Game })
  setMaps(16, [], [{ name: 'room', x: 0, y: 0, width: 4, height: 4, tilesets: [], planes: [new Uint32Array(16)], actors: [{ actor: 'hero', id: 'aaaaaaaa', x: 8, y: 8, values: {} }], sprites: [] }])
}

describe('log()', () => {
  it('says who logged and at which update, wherever the code runs', () => {
    const got: string[] = []
    playHero()
    keepLog((values, by, tick) => got.push(`${tick} ${by}: ${String(values[0])}`))
    startGame()
    updateGame()
    updateGame()
    expect(players.length).toBe(1)
    expect(got).toEqual([
      '0 hero aaaaaaaa: create', '0 hero aaaaaaaa: draw', '0 service game: ui',
      '1 hero aaaaaaaa: script', '1 hero aaaaaaaa: draw', '1 service game: ui',
      '2 hero aaaaaaaa: until', '2 hero aaaaaaaa: draw', '2 service game: ui',
    ])
  })

  it('does nothing where nobody keeps the log: an exported game', () => {
    playHero()
    startGame()
    expect(() => updateGame()).not.toThrow()
  })
})

describe("Play's log", () => {
  it('keeps values as they were, and shows an actor by its values', () => {
    const play = new PlayLog()
    playHero()
    keepLog((values, by, tick) => play.write(values, by, tick, ''))
    startGame()
    updateGame()
    const row = play.rows.find((r) => r.values[0] === 'script')!
    expect(row.values[1]).toMatchObject({ actor: 'hero', id: 'aaaaaaaa', health: 3 })
    const items = ['key']
    play.write([items, undefined, new Map([['a', 1]]), new Set([2]), NaN], 'hero', 9, '')
    items.push('sword')
    expect(play.rows.at(-1)!.values).toEqual([['key'], 'undefined', [['a', 1]], [2], 'NaN'])
    expect(logText(play.rows.at(-1)!)).toBe('["key"] undefined [["a",1]] [2] NaN')
  })

  it('keeps a line that logs at every update on one row, each turn of a loop on its own', () => {
    const play = new PlayLog()
    for (const tick of [1, 2, 3]) for (const v of ['a', 'b']) play.write([v + tick], 'hero 1', tick, at(5))
    play.write(['other'], 'hero 2', 3, at(5))
    play.write(['later'], 'hero 1', 9, at(5))
    expect(play.rows.map((r) => `${r.tick} ${r.by} ${logText(r)} ${r.count}`)).toEqual(['3 hero 1 a3 3', '3 hero 1 b3 3', '3 hero 2 other 1', '9 hero 1 later 1'])
  })

  it('keeps render.ts on one row, however many frames an update is shown for', () => {
    const play = new PlayLog()
    for (const tick of [1, 1, 1, 2, 2]) play.write([tick], 'render.ts', tick, at(5))
    expect(play.rows.map((r) => r.count)).toEqual([5])
  })

  it("names the line of the game's own file", () => {
    const play = new PlayLog()
    // Line 2 of game.js, column 1: line 5 of the source.
    play.start({ sources: ['actors/hero.ts'], mappings: ';AAIA' })
    play.write(['x'], 'hero', 1, at(2, 4))
    expect(plainRow(play.rows[0])).toEqual({ tick: 1, by: 'hero', values: ['x'], at: 'actors/hero.ts:5', count: 1 })
    play.start(null)
    expect(play.rows).toEqual([])
  })

  it('lists what a step logged, apart from the rows before it', () => {
    const play = new PlayLog()
    play.write([1], 'hero', 1, at(5))
    play.mark()
    play.write([2], 'hero', 2, at(5))
    play.write([3], 'hero', 3, at(5))
    expect(play.sinceMark().map((r) => [r.values[0], r.count])).toEqual([[3, 2]])
    expect(play.rows.length).toBe(2)
  })

  it('drops the oldest rows', () => {
    const play = new PlayLog()
    for (let i = 0; i < LOG_ROWS + 5; i++) play.write([i], 'hero', i * 10, at(5))
    expect(play.rows.length).toBe(LOG_ROWS)
    expect(play.rows[0].values).toEqual([5])
    expect(play.added).toBe(LOG_ROWS + 5)
  })
})
