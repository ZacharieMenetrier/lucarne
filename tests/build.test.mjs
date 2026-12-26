// The build is the server's (plain JavaScript, run by node): so is its test.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { gameBuilder } from '../server/build.mjs'
import { gameSources, gameTexts } from '../server/rules.mjs'
import { newFolder } from './folders.mjs'
import * as engine from '../runtime/index.ts'
import { importGame, loadGame } from '../runtime/engine.ts'
import { actorClasses } from '../runtime/world.ts'
import { serviceNames } from '../runtime/services.ts'
import { writeGameTypes } from '../server/gametypes.mjs'

const quiet = { info() {}, error() {} }
let dir = ''

/** A game folder with these files (and the engine's tsconfig.json and lucarne.d.ts), built into game.js. */
async function build(files) {
  dir = newFolder(files)
  await writeGameTypes(dir)
  return await gameBuilder(dir, quiet).build()
}

/** Imports game.js as the editor does, with the engine as `lucarne`, and registers what it gives. */
async function run() {
  globalThis.__lucarne = engine
  loadGame()
  await importGame(() => import(pathToFileURL(path.join(dir, 'game.js')).href))
}

/** The rule errors of a build of these files, as `file:line:col message` lines. */
async function broken(files) {
  const r = await build(files)
  expect(r.ok).toBe(false)
  return r.error.split('\n')
}

describe('building game.js', () => {
  it('gives every actor and service file by name, registered once imported', async () => {
    const result = await build({
      'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n",
      'actors/big-hero.ts': "import Hero from './hero'\nexport default class BigHero extends Hero {}\n",
      'services/inventory.ts': "import { Service } from 'lucarne'\nexport default class Inventory extends Service { coins = 0 }\n",
      'code/helpers.ts': 'export const TWO = 2\n',
    })
    expect(result).toEqual({ ok: true, typeErrors: [] })
    await run()
    expect([...actorClasses().keys()]).toEqual(['big-hero', 'hero'])
    expect(serviceNames()).toEqual(['inventory'])
  })

  it('finds actors and services in any folders, known by their name alone', async () => {
    const result = await build({
      'actors/enemies/forest/slime.ts': "import { Actor } from 'lucarne'\nexport default class Slime extends Actor {}\n",
      'actors/hero.ts': "import Slime from './enemies/forest/slime'\nexport default class Hero extends Slime {}\n",
      'services/ui/menus.ts': "import { Service } from 'lucarne'\nexport default class Menus extends Service {}\n",
    })
    expect(result).toEqual({ ok: true, typeErrors: [] })
    await run()
    expect([...actorClasses().keys()]).toEqual(['hero', 'slime'])
    expect(serviceNames()).toEqual(['menus'])
  })

  it('needs no actor: a game can be services alone, or code alone', async () => {
    expect(await build({ 'services/game.ts': "import { Service } from 'lucarne'\nexport default class Game extends Service {}\n" })).toEqual({ ok: true, typeErrors: [] })
  })

  it('says when there is no code at all, or a file name maps could not use', async () => {
    expect(await build({})).toMatchObject({ ok: false, missing: true })
    expect(await build({ 'actors/Hero.ts': 'export default 1\n' })).toMatchObject({ ok: false, error: expect.stringContaining('actors/Hero.ts: the file name of an actor') })
  })

  it('lists type errors without failing the build: they block Play', async () => {
    const r = await build({ 'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {\n  x = 3\n}\n" })
    expect(r.ok).toBe(true)
    expect(r.typeErrors).toEqual([expect.objectContaining({ file: 'actors/hero.ts', line: 3, col: 3, message: expect.stringContaining('TS2610') })])
  })

  it("lists the mistakes in the game's shaders with the type errors: they block Play too", async () => {
    const r = await build({
      'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n",
      'shaders/smoke.glsl': 'uniform float density = 0.5;\nuniform float a = 1.0; uniform float b;\nvec4 draw(vec2 at) { return vec4(density); }\n',
      'shaders/fine.glsl': 'vec4 draw(vec2 at) { return vec4(1.0); }\n',
    })
    expect(r).toEqual({ ok: true, typeErrors: [{ file: 'shaders/smoke.glsl', line: 2, col: 1, message: expect.stringContaining('One value per line') }] })
  })

  it('lists the mistakes in texts.json too, never a missing translation', async () => {
    const hero = "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n"
    const texts = '{\n  "languages": ["en", "sv"],\n  "texts": {\n    "Title": {\n      "hi": { "en": "Hi" },\n      "by": { "en": "By {who}", "sv": "Av {vem}" }\n    }\n  }\n}\n'
    const r = await build({ 'actors/hero.ts': hero, 'texts.json': texts })
    expect(r).toEqual({ ok: true, typeErrors: [{ file: 'texts.json', line: 6, col: 7, message: expect.stringContaining('{vem}') }] })
    expect(await build({ 'actors/hero.ts': hero, 'texts.json': texts.replace('{vem}', '{who}') })).toEqual({ ok: true, typeErrors: [] })
  })

  it('finds shaders in any folders, known by their name alone', async () => {
    const draw = 'vec4 draw(vec2 at) { return vec4(1.0); }\n'
    const r = await build({
      'actors/hero.ts': "import { Actor, shader } from 'lucarne'\nexport default class Hero extends Actor {\n  glow = shader('glow')\n}\n",
      'shaders/ui/deep/glow.glsl': draw,
      'shaders/ui/fill.glsl': draw,
      'shaders/water/foam.glsl': draw,
      'shaders/snow/foam.glsl': draw,
    })
    expect(r).toEqual({ ok: true, typeErrors: [
      { file: 'shaders/ui/fill.glsl', line: 1, col: 1, message: expect.stringContaining("replaces the engine's fill shader") },
      { file: 'shaders/water/foam.glsl', line: 1, col: 1, message: expect.stringContaining('shaders/water/foam.glsl and shaders/snow/foam.glsl have the same name') },
    ] })
  })

  it("puts the game's own render.ts in game.js, its pipeline once imported; checks it as code", async () => {
    const hero = "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n"
    // Without render.ts, the engine's: game.js exports no render.
    expect(await build({ 'actors/hero.ts': hero })).toEqual({ ok: true, typeErrors: [] })
    expect(fs.readFileSync(path.join(dir, 'game.js'), 'utf8')).not.toMatch(/export \{[^}]*render/)
    // The engine's own, copied: it builds and type-checks as it is.
    const engineRender = fs.readFileSync(new URL('../runtime/render.ts', import.meta.url), 'utf8')
    expect(await build({ 'actors/hero.ts': hero, 'render.ts': engineRender })).toEqual({ ok: true, typeErrors: [] })
    const mod = await import(pathToFileURL(path.join(dir, 'game.js')).href)
    expect(typeof mod.render).toBe('function')
    expect(mod.values).toBe(undefined)
    // Its values, when it declares some, go with it.
    const valued = engineRender.replace("import type { Frame } from 'lucarne'", "import { number, type Frame } from 'lucarne'\nexport const values = { depth: number(1) }")
    expect(await build({ 'actors/hero.ts': hero, 'render.ts': valued })).toEqual({ ok: true, typeErrors: [] })
    const withValues = await import(pathToFileURL(path.join(dir, 'game.js')).href)
    expect(Object.keys(withValues.values)).toEqual(['depth'])
    // Checked as the game's code: the rules, then tsc.
    expect(await broken({ 'actors/hero.ts': hero, 'render.ts': "import type { Frame } from 'lucarne'\nexport function draw(frame: Frame) { Math.random() }\n" })).toEqual([
      'render.ts:1:1 render.ts is the game\'s own pipeline: it exports `function render(frame: Frame)`, as lucarne/render.ts does (copy that file to start from it).',
      'render.ts:2:38 Math.random breaks replays: use random() from lucarne.',
    ])
    const r = await build({ 'actors/hero.ts': hero, 'render.ts': "import type { Frame } from 'lucarne'\nexport function render(frame: Frame) { frame.screen.draw(frame.ground, { blend: 'screen' }) }\n" })
    expect(r.typeErrors).toEqual([expect.objectContaining({ file: 'render.ts', line: 2 })])
  })

  it("refuses a game's copy of an engine's shader that drops a value the engine gives it", async () => {
    const r = await build({
      'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n",
      'shaders/fill.glsl': 'vec4 draw(vec2 at) { return vec4(1.0); }\n',
      'shaders/text.glsl': 'uniform vec4 color;\nuniform float wave = 0.0;\nvec4 draw(vec2 at) { return color; }\n',
    })
    expect(r.typeErrors).toEqual([{ file: 'shaders/fill.glsl', line: 1, col: 1, message: expect.stringContaining("replaces the engine's fill shader, which is given color") }])
  })

  it('imports a text file of code/ as its text, nothing escaped', async () => {
    const text = "A crowded café. \\n stays written.\n[chapter.one]\n"
    const result = await build({
      'code/writing/story.txt': text,
      'services/story.ts': "import { Service } from 'lucarne'\nimport story from '../code/writing/story.txt'\nexport default class Story extends Service { text: string = story }\n",
    })
    expect(result).toEqual({ ok: true, typeErrors: [] })
    expect(fs.readFileSync(path.join(dir, 'game.js'), 'utf8')).toContain(JSON.stringify(text))
  }, 60000)

  it('finds the texts of code/ at any depth, apart from the code', () => {
    dir = newFolder({ 'code/writing/story.txt': '', 'code/a.txt': '', 'code/a.ts': '', 'actors/notes.txt': '' })
    expect(gameTexts(dir)).toEqual(['code/a.txt', 'code/writing/story.txt'])
    expect(gameSources(dir)).toEqual(['code/a.ts'])
  })

  it('rejects a text import outside code/, even in a helper the entry does not use', async () => {
    expect(await build({
      'writing/story.txt': 'A story',
      'code/helper.ts': "export { default as story } from '../writing/story.txt'\n",
    })).toMatchObject({ ok: false, error: expect.stringMatching(/^code\/helper\.ts:1:\d+ Text imports live in code\//) })
  })

  it('reports a missing text file at the import', async () => {
    expect(await build({
      'code/helper.ts': "import story from './story.txt'\nexport { story }\n",
    })).toMatchObject({ ok: false, error: expect.stringMatching(/^code\/helper\.ts:1:\d+ Text import .* needs a file at code\/story\.txt/) })
  })

  it('keeps the source map in memory, its sources relative to the game folder', async () => {
    dir = newFolder({ 'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n" })
    await writeGameTypes(dir)
    const b = gameBuilder(dir, quiet)
    await b.build()
    expect(b.sourceMap().sources).toContain('actors/hero.ts')
    expect(fs.readFileSync(path.join(dir, 'game.js'), 'utf8')).not.toContain('sourceMappingURL')
  })

  it("writes the game's types again when a tileset comes, not when one is drawn on", async () => {
    dir = newFolder({ 'actors/hero.ts': "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n" })
    fs.mkdirSync(path.join(dir, 'tiles'))
    const b = gameBuilder(dir, quiet)
    await b.build()
    const types = path.join(dir, 'lucarne', 'lucarne.d.ts')
    fs.writeFileSync(path.join(dir, 'tiles/farm.png'), 'a')
    b.changed('tiles/farm.png')
    await vi.waitFor(() => expect(fs.readFileSync(types, 'utf8')).toContain("type Tileset = 'farm';"), { timeout: 4000 })
    // Drawn on: the same tilesets, no build (the types are not written again).
    fs.writeFileSync(types, 'kept')
    fs.writeFileSync(path.join(dir, 'tiles/farm.png'), 'b')
    b.changed('tiles/farm.png')
    await new Promise((r) => setTimeout(r, 300))
    expect(fs.readFileSync(types, 'utf8')).toBe('kept')
  })
})

describe('the rules of game code', () => {
  const actor = (body, name = 'Hero', head = "import { Actor, wait, type Script } from 'lucarne'") => `${head}\nexport default class ${name} extends Actor {\n${body}\n}\n`

  it('refuse async, await and for await, at their place', async () => {
    expect(await broken({ 'actors/hero.ts': actor('  async go() {\n    await 1\n  }') })).toEqual([
      'actors/hero.ts:3:3 Game code has no async: use a script (function*) and yield wait(), press(), tap(), until() or a signal.',
      'actors/hero.ts:4:5 Game code has no async: use a script (function*) and yield wait(), press(), tap(), until() or a signal.',
    ])
  })

  it('refuse the time, randomness, storage and screen the engine owns, unless the file declares its own', async () => {
    expect(await broken({ 'code/a.ts': 'export const r = Math.random()\nexport const t = Date.now()\nsetTimeout(() => {}, 1)\nconsole.log(1)\n' })).toEqual([
      'code/a.ts:1:18 Math.random breaks replays: use random() from lucarne.',
      'code/a.ts:2:18 Date is not available to games: the engine owns time, storage and the screen.',
      'code/a.ts:3:1 setTimeout is not available to games: the engine owns time, storage and the screen.',
      "code/a.ts:4:1 console is not available to games: use log() from lucarne, shown in Play's Log.",
    ])
    // A name of its own, a property named so, a type: fine.
    const ok = await build({ 'code/a.ts': 'const Date = 3\nexport const o = { window: 1, fetch: Date }\nexport const p = o.window\nexport type T = Promise<number>\n' })
    expect(ok.ok).toBe(true)
  })

  it('refuse an endless loop that never yields, and let those that leave or wait through', async () => {
    expect(await broken({ 'actors/hero.ts': actor('  *go(): Script {\n    for (;;) {\n      this.x++\n    }\n  }') })).toEqual([
      'actors/hero.ts:4:5 This loop never yields and would freeze the game: add yield wait() inside it.',
    ])
    const ok = await build({
      'actors/hero.ts': actor([
        '  *a(): Script { for (;;) { for (let i = 0; i < 3; i++) yield wait() } }',
        '  b() { while (true) { if (this.x > 3) break } }',
        '  c() { outer: for (;;) { for (;;) { break outer } } }',
        '  d() { do { return } while (true) }',
      ].join('\n')),
    })
    expect(ok.ok).toBe(true)
  })

  it('count neither a break that only leaves an inner loop, nor a yield in a function inside', async () => {
    const lines = await broken({ 'code/a.ts': 'export function f() {\n  while (true) {\n    for (;;) { break }\n    const g = function* () { yield 1 }\n  }\n}\n' })
    expect(lines).toEqual(['code/a.ts:2:3 This loop never yields and would freeze the game: add yield wait() inside it.'])
  })

  it('keep services in services/, each its default export extending Service', async () => {
    expect(await broken({ 'code/a.ts': "import { Service } from 'lucarne'\nexport class Lost extends Service {}\n" })).toEqual([
      'code/a.ts:2:8 A service is services/<name>.ts, its default export extending Service: services live in services/.',
    ])
    expect(await broken({ 'services/hud.ts': 'export const x = 1\n' })).toEqual([
      'services/hud.ts:1:1 A service is services/<name>.ts, its default export extending Service: `export default class Hud extends Service`. A helper goes in code/.',
    ])
  })

  it('name classes after their files', async () => {
    expect(await broken({ 'actors/hero.ts': actor('', 'Villager') })).toEqual([
      'actors/hero.ts:2:22 actors/hero.ts exports class Villager: name it Hero (the class is named after its file).',
    ])
    expect(await broken({
      'actors/big-slime.ts': actor('', 'BigSlime'),
      'actors/big_slime.ts': actor('', 'BigSlime'),
    })).toEqual(['actors/big_slime.ts:2:22 actors/big_slime.ts and actors/big-slime.ts both give the class BigSlime: rename one of the files.'])
    expect(await broken({
      'actors/cave/slime.ts': actor('', 'Slime'),
      'actors/forest/slime.ts': actor('', 'Slime'),
      'actors/forest/paths.ts': 'export const x = 1\n',
    })).toEqual([
      'actors/forest/paths.ts:1:1 actors/forest/paths.ts must end with `export default class Paths extends Actor` (or a class extending one). A helper goes in code/.',
      'actors/forest/slime.ts:2:22 actors/forest/slime.ts and actors/cave/slime.ts both give the class Slime: rename one of the files.',
    ])
    expect(await broken({ 'actors/2d.ts': actor('', 'Hero') })).toContain('actors/2d.ts:1:1 actors/2d.ts: the file name of an actor starts with a letter (it is the name of its class, in PascalCase).')
  })

  it('say plainly that a field before a function* needs a semicolon', async () => {
    expect(await broken({ 'actors/hero.ts': actor('  pick = 0\n\n  *go(): Script {\n    yield wait()\n  }') })).toEqual([
      'actors/hero.ts:5:3 This field is followed by a function*, whose * multiplies it: end the field with a ; (or move the function* above it).',
    ])
  })
})
