// The example game (tests/example-game), a small game using most of the API: built and type-checked as
// `lucarne dev` does, then played through update by update, as an AI plays a game with
// `window.lucarne`: the title, a new game, the chest, the guard's save, then a new Play that
// continues where it was saved.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import './browser.ts'
import * as engine from '../runtime/index.ts'
import { playGame } from '../runtime/engine.ts'
import { FONT_COLUMNS, FONT_ROWS } from '../runtime/fonts.ts'
import { MemoryStore, allSaves, openSaves } from '../runtime/saves.ts'
import { Runner } from '../runtime/runner.ts'
import { writtenText } from '../runtime/frame.ts'
import { describeActors, describeServices } from '../editor/src/play/handle.ts'
import { parseMap } from '../editor/src/map.ts'
import { parseTexts } from '../server/texts.mjs'
import { gameBuilder } from '../server/build.mjs'
import { writeGameTypes } from '../server/gametypes.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let dir = ''
let built = null
const store = new MemoryStore()
let runner = null
let imports = 0

/** The game's data, as the editor reads it: sprites by their JSON (no pictures in node), the map, a font. */
function gameData() {
  const sheet = {}
  const sprites = fs.readdirSync(path.join(dir, 'sprites')).filter((f) => f.endsWith('.json')).map((f) => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'sprites', f), 'utf8'))
    return { name: f.slice(0, -5), frameWidth: meta.frameWidth, frameHeight: meta.frameHeight, durations: meta.frames.map((x) => x.duration), origin: meta.origin, boxes: meta.frames.map((x) => x.boxes ?? []), sheet }
  })
  const maps = fs.readdirSync(path.join(dir, 'maps')).map((f) => parseMap(f.slice(0, -5), fs.readFileSync(path.join(dir, 'maps', f), 'utf8')))
  // Every cell inked half: enough to write with (what is written is what the test reads).
  const font = { name: 'm5x7', sheet, width: 8 * FONT_COLUMNS, height: 8 * FONT_ROWS, ink: (x) => x % 8 < 4 }
  return { settings: JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8')), texts: parseTexts(fs.readFileSync(path.join(dir, 'texts.json'), 'utf8')), sprites, maps, fonts: [font] }
}

/** `lucarne.play({ seed })`: the game from scratch, its code imported anew. */
async function play(seed) {
  runner?.stop()
  await openSaves(store)
  globalThis.__lucarne = engine
  const data = gameData()
  runner = new Runner({ width: 0, height: 0, getContext: () => null, addEventListener() {}, removeEventListener() {} }, (err) => { throw err }, (s) => playGame(data, () => import(`${pathToFileURL(path.join(dir, 'game.js')).href}?v=${++imports}`), s), seed, { width: 320, height: 176 })
  await runner.start()
}

/** `lucarne.step(n, buttons)`. */
const step = (n, buttons = []) => runner.step(n, buttons)
/** Steps until `done()`, at most `max` updates. */
async function stepUntil(done, buttons = [], max = 600) {
  for (let i = 0; i < max && !done(); i++) await step(1, buttons)
  expect(done()).toBe(true)
}
const actor = (name) => describeActors().find((a) => a.actor === name)

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-example-'))
  fs.cpSync(path.join(here, 'example-game'), dir, { recursive: true })
  await writeGameTypes(dir)
  built = await gameBuilder(dir, { info() {}, error() {} }).build()
}, 60000)

afterAll(() => {
  runner?.stop()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('the example game', () => {
  it('builds with no type error', () => {
    expect(built).toEqual({ ok: true, typeErrors: [] })
  })

  it('plays through: title, new game, chest, guard, save, continue', async () => {
    // 1. The title: the world waits behind its menu.
    await play(1)
    await stepUntil(() => engine.game.frozen && describeServices().menus.options.length === 2)
    expect(describeServices().menus.options).toEqual(['title-new-game', 'title-continue'])

    // 2. New game: the next update, the world runs.
    await step(1, ['south'])
    await step(1)
    expect(engine.game.frozen).toBe(false)
    const startX = actor('hero').x
    await step(1, ['right'])
    expect(actor('hero').x).toBeGreaterThan(startX)

    // 3. To the chest, picking the coins on the way (whoever moves checks); then open it.
    await stepUntil(() => actor('hero').x >= 108, ['right'])
    await step(5, ['right'])
    expect(describeServices().inventory.coins).toBe(2)
    await step(1)
    await step(1, ['south'])
    expect(describeServices().inventory.items).toEqual(['key'])
    expect(actor('chest')).toMatchObject({ id: 'chest001', isOpen: true })

    // 4. To the guard (around the chest), and talk: three boxes, each a press.
    await stepUntil(() => actor('hero').y >= 112, ['down'])
    await stepUntil(() => actor('hero').x >= 200, ['right'])
    await step(20, ['up'])
    await step(1)
    await step(1, ['south'])
    expect(engine.game.frozen).toBe(true)
    for (const [box, line] of ['Halt!', 'The chest is yours, traveler.', 'Your progress is saved.'].entries()) {
      await stepUntil(() => describeServices().dialogue.box === box && describeServices().dialogue.shown >= line.length)
      expect(writtenText().map((t) => t.text)).toContain(line)
      await step(1)
      await step(1, ['south'])
    }
    await step(2)
    expect(engine.game.frozen).toBe(false)
    const saved = allSaves().slot1
    expect(saved.opened).toEqual(['chest001'])
    const at = { x: actor('hero').x, y: actor('hero').y }
    expect(saved.at).toEqual(at)

    // 5. A new Play, then Continue: the chest is open, the key held, the hero where saved.
    await play(1)
    await stepUntil(() => describeServices().menus.options.length === 2)
    await step(1, ['down'])
    await step(1)
    await step(1, ['south'])
    await step(1)
    expect(actor('chest').isOpen).toBe(true)
    expect(describeServices().inventory.items).toEqual(['key'])
    expect(describeServices().inventory.coins).toBe(2)
    expect({ x: actor('hero').x, y: actor('hero').y }).toEqual(at)
  }, 60000)
})
