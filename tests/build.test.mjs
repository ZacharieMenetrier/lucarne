// The build is the server's (plain JavaScript, run by node): so is its test.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { gameBuilder } from '../server/build.mjs'
import { changeFeed, lucarneFs } from '../server/fs-plugin.mjs'
import { gameSources, gameTexts } from '../server/rules.mjs'
import { versionOf } from '../server/version.mjs'
import { unpackFiles } from '../editor/src/storage.ts'
import * as engine from '../runtime/index.ts'
import { importGame, loadGame } from '../runtime/engine.ts'
import { actorClasses } from '../runtime/world.ts'
import { serviceNames } from '../runtime/services.ts'
import { writeGameTypes } from '../server/gametypes.mjs'

const quiet = { info() {}, error() {} }
let dir = ''

/** A game folder with these files (and the engine's tsconfig.json and lucarne.d.ts), built into game.js. */
async function build(files) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-build-'))
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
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

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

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
    fs.rmSync(dir, { recursive: true, force: true })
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
    fs.rmSync(dir, { recursive: true, force: true })
    // The engine's own, copied: it builds and type-checks as it is.
    const engineRender = fs.readFileSync(new URL('../runtime/render.ts', import.meta.url), 'utf8')
    expect(await build({ 'actors/hero.ts': hero, 'render.ts': engineRender })).toEqual({ ok: true, typeErrors: [] })
    const mod = await import(pathToFileURL(path.join(dir, 'game.js')).href)
    expect(typeof mod.render).toBe('function')
    expect(mod.values).toBe(undefined)
    fs.rmSync(dir, { recursive: true, force: true })
    // Its values, when it declares some, go with it.
    const valued = engineRender.replace("import type { Frame } from 'lucarne'", "import { number, type Frame } from 'lucarne'\nexport const values = { depth: number(1) }")
    expect(await build({ 'actors/hero.ts': hero, 'render.ts': valued })).toEqual({ ok: true, typeErrors: [] })
    const withValues = await import(pathToFileURL(path.join(dir, 'game.js')).href)
    expect(Object.keys(withValues.values)).toEqual(['depth'])
    fs.rmSync(dir, { recursive: true, force: true })
    // Checked as the game's code: the rules, then tsc.
    expect(await broken({ 'actors/hero.ts': hero, 'render.ts': "import type { Frame } from 'lucarne'\nexport function draw(frame: Frame) { Math.random() }\n" })).toEqual([
      'render.ts:1:1 render.ts is the game\'s own pipeline: it exports `function render(frame: Frame)`, as lucarne/render.ts does (copy that file to start from it).',
      'render.ts:2:38 Math.random breaks replays: use random() from lucarne.',
    ])
    fs.rmSync(dir, { recursive: true, force: true })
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
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-texts-'))
    fs.mkdirSync(path.join(dir, 'code/writing'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'actors'))
    for (const file of ['code/writing/story.txt', 'code/a.txt', 'code/a.ts', 'actors/notes.txt']) fs.writeFileSync(path.join(dir, file), '')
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
    fs.rmSync(dir, { recursive: true, force: true })
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-build-'))
    fs.mkdirSync(path.join(dir, 'actors'))
    fs.writeFileSync(path.join(dir, 'actors/hero.ts'), "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n")
    await writeGameTypes(dir)
    const b = gameBuilder(dir, quiet)
    await b.build()
    expect(b.sourceMap().sources).toContain('actors/hero.ts')
    expect(fs.readFileSync(path.join(dir, 'game.js'), 'utf8')).not.toContain('sourceMappingURL')
  })
  it("writes the game's types again when a tileset comes, not when one is drawn on", async () => {
    fs.rmSync(dir, { recursive: true, force: true })
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-build-'))
    fs.mkdirSync(path.join(dir, 'tiles'))
    fs.mkdirSync(path.join(dir, 'actors'))
    fs.writeFileSync(path.join(dir, 'actors/hero.ts'), "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n")
    const b = gameBuilder(dir, quiet)
    await b.build()
    const types = path.join(dir, 'lucarne', 'lucarne.d.ts')
    const settle = () => new Promise((r) => setTimeout(r, 300))
    fs.writeFileSync(path.join(dir, 'tiles/farm.png'), 'a')
    b.changed('tiles/farm.png')
    await settle()
    expect(fs.readFileSync(types, 'utf8')).toContain("type Tileset = 'farm';")
    // Drawn on: the same tilesets, no build (the types are not written again).
    fs.writeFileSync(types, 'kept')
    fs.writeFileSync(path.join(dir, 'tiles/farm.png'), 'b')
    b.changed('tiles/farm.png')
    await settle()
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

describe('the server', () => {
  /** Asks the server of a game folder holding these files; resolves with the status and body. */
  async function ask(files, url) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-server-'))
    for (const [file, data] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), data)
    }
    let handler = null
    let close = () => {}
    lucarneFs(dir).configureServer({
      config: { logger: quiet },
      httpServer: { on: (_, f) => (close = f) },
      middlewares: { use: (_, f) => (handler = f) },
      ws: { send() {}, on() {} },
    })
    try {
      return await new Promise((resolve) => {
        const res = { statusCode: 200, setHeader() {}, end: (body) => resolve({ status: res.statusCode, body: new Uint8Array(body ?? []) }) }
        handler({ url, method: 'GET', headers: {} }, res)
      })
    } finally {
      close()
    }
  }

  it('sends a whole folder in one response, files as they are', async () => {
    const png = Buffer.from([137, 80, 78, 71, 0, 255])
    const { status, body } = await ask({ 'sprites/hero.png': png, 'sprites/hero.json': '{"a":1}', 'sprites/.hidden': 'x', 'sprites/farm/cow.png': 'y', 'sprites/farm/old/cow.png': 'z', 'sprites/My Farm/pig.png': 'z' }, '/files?dir=sprites')
    expect(status).toBe(200)
    const files = unpackFiles(body)
    // Those of its groups too, one level deep, and after its own.
    expect([...files.keys()]).toEqual(['hero.json', 'hero.png', 'farm/cow.png'])
    expect([...files.get('hero.png')]).toEqual([...png])
    expect(new TextDecoder().decode(files.get('hero.json'))).toBe('{"a":1}')
  })

  it('takes away a group folder with its last file, and no other folder', async () => {
    const server = serve({ 'sprites/farm/cow.png': 'c', 'sprites/farm/cow.json': '{}', 'maps/town.json': '{}' })
    try {
      await server.request('DELETE', '/fs?path=sprites/farm/cow.png')
      expect(fs.existsSync(path.join(dir, 'sprites/farm'))).toBe(true)
      await server.request('DELETE', '/fs?path=sprites/farm/cow.json')
      await server.request('DELETE', '/fs?path=maps/town.json')
      expect(fs.readdirSync(path.join(dir, 'sprites'))).toEqual([])
      expect(fs.existsSync(path.join(dir, 'maps'))).toBe(true)
    } finally {
      server.close()
    }
  })

  it('makes, lists, moves and deletes the folders of the code, never one that holds something', async () => {
    const server = serve({ 'actors/enemies/slime.ts': 'x', 'actors/enemies/notes.md': 'n', 'sprites/farm/cow.png': 'c' })
    const folders = async () => JSON.parse((await server.request('GET', '/code')).body).folders
    try {
      // A shader's too, which stay when their last file goes.
      expect((await server.request('POST', '/folder?path=shaders/ui')).status).toBe(204)
      await fs.promises.writeFile(path.join(dir, 'shaders/ui/glow.glsl'), 'x')
      expect(JSON.parse((await server.request('GET', '/code')).body)).toEqual({ files: ['actors/enemies/slime.ts', 'shaders/ui/glow.glsl'], folders: ['actors/enemies', 'shaders/ui'] })
      await server.request('DELETE', '/fs?path=shaders/ui/glow.glsl')
      expect(await folders()).toEqual(['actors/enemies', 'shaders/ui'])
      expect((await server.request('DELETE', '/folder?path=shaders/ui')).status).toBe(204)
      expect((await server.request('POST', '/folder?path=code/ai/path')).status).toBe(204)
      expect(await folders()).toEqual(['actors/enemies', 'code/ai', 'code/ai/path'])
      // Whole, with the files the page does not list.
      expect((await server.request('POST', '/folder?path=actors/enemies&to=actors/world/foes')).status).toBe(204)
      expect(fs.readdirSync(path.join(dir, 'actors/world/foes')).sort()).toEqual(['notes.md', 'slime.ts'])
      expect((await server.request('POST', '/folder?path=code/ai&to=actors/world')).status).toBe(409)
      expect((await server.request('POST', '/folder?path=code/ai&to=code/ai/in')).status).toBe(400)
      // Its last file gone, a folder stays; it is deleted empty only.
      expect((await server.request('DELETE', '/folder?path=actors/world')).status).toBe(409)
      await server.request('DELETE', '/fs?path=actors/world/foes/slime.ts')
      expect((await server.request('DELETE', '/folder?path=actors/world/foes')).status).toBe(409)
      fs.renameSync(path.join(dir, 'actors/world/foes/notes.md'), path.join(dir, 'actors/world/foes/.DS_Store'))
      expect((await server.request('DELETE', '/folder?path=actors/world/foes')).status).toBe(204)
      expect(await folders()).toEqual(['actors/world', 'code/ai', 'code/ai/path'])
      for (const bad of ['actors', 'sprites/farm', '../x', 'actors/../sprites', 'actors/.git']) expect((await server.request('DELETE', `/folder?path=${bad}`)).status, bad).toBe(400)
    } finally {
      server.close()
    }
  })

  it('sends no files for a folder that does not exist, and refuses paths out of the game', async () => {
    expect(unpackFiles((await ask({}, '/files?dir=maps')).body).size).toBe(0)
    expect((await ask({}, '/files?dir=..')).status).toBe(400)
  })

  it('refuses requests from another site, "null" origins included', async () => {
    const server = serve({})
    try {
      const from = (origin) => server.request('GET', '/info', { host: 'localhost:5173', origin })
      expect((await from('http://localhost:5173')).status).toBe(200)
      expect((await from('https://example.com')).status).toBe(403)
      expect((await from('null')).status).toBe(403)
    } finally {
      server.close()
    }
  })

  /** The server of a game folder holding these files: asks it, and hears what it sends over Vite's websocket. */
  function serve(files) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-server-'))
    for (const [file, data] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), data)
    }
    let handler = null
    let close = () => {}
    const sent = []
    lucarneFs(dir).configureServer({
      config: { logger: quiet },
      httpServer: { on: (_, f) => (close = f) },
      middlewares: { use: (_, f) => (handler = f) },
      ws: { send: (event, data) => sent.push({ event, ...data }), on() {} },
    })
    const request = (method, url, headers = {}, body = '') =>
      new Promise((resolve) => {
        const req = Object.assign(new EventEmitter(), { url, method, headers })
        const res = { statusCode: 200, setHeader() {}, end: (b) => resolve({ status: res.statusCode, body: String(b ?? '') }) }
        handler(req, res)
        req.emit('data', Buffer.from(body))
        req.emit('end')
      })
    return { request, sent, close: () => close() }
  }

  it('writes and deletes a file only over the version the editor says it replaces', async () => {
    const town = '{"a":1}'
    const server = serve({ 'maps/town.json': town })
    try {
      const put = (base, body) => server.request('PUT', '/fs?path=maps/town.json', base === undefined ? {} : { 'x-lucarne-base': base }, body)
      expect((await put(versionOf(Buffer.from('{"a":0}')), 'mine')).status).toBe(409)
      expect(fs.readFileSync(path.join(dir, 'maps/town.json'), 'utf8')).toBe(town)
      expect((await put(versionOf(Buffer.from(town)), '{"a":2}')).status).toBe(204)
      expect((await put('-', 'new')).status).toBe(409)
      expect((await server.request('PUT', '/fs?path=maps/house.json', { 'x-lucarne-base': '-' }, 'house')).status).toBe(204)
      // Without a version: whatever is there (a file the editor never read).
      expect((await put(undefined, '{"a":3}')).status).toBe(204)
      expect((await server.request('DELETE', '/fs?path=maps/town.json', { 'x-lucarne-base': versionOf(Buffer.from(town)) })).status).toBe(409)
      expect((await server.request('DELETE', '/fs?path=maps/town.json', { 'x-lucarne-base': versionOf(Buffer.from('{"a":3}')) })).status).toBe(204)
      expect(fs.existsSync(path.join(dir, 'maps/town.json'))).toBe(false)
    } finally {
      server.close()
    }
  })

  it('takes two saves of one file at once one after the other: the second, over the same version, is refused', async () => {
    const town = '{"a":1}'
    const server = serve({ 'maps/town.json': town })
    try {
      const base = { 'x-lucarne-base': versionOf(Buffer.from(town)) }
      const [a, b] = await Promise.all([
        server.request('PUT', '/fs?path=maps/town.json', base, 'first'),
        server.request('PUT', '/fs?path=maps/town.json', base, 'second'),
      ])
      expect([a.status, b.status]).toEqual([204, 409])
      expect(fs.readFileSync(path.join(dir, 'maps/town.json'), 'utf8')).toBe('first')
      expect(fs.readdirSync(path.join(dir, 'maps'))).toEqual(['town.json'])
    } finally {
      server.close()
    }
  })

  it("sends each change to the editor's files once it settles, with its version", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-server-'))
    const sent = []
    const folders = []
    const changed = changeFeed(dir, (rel, version) => sent.push([rel, version]), (rel) => folders.push(rel))
    fs.mkdirSync(path.join(dir, 'maps/deep/er'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'maps/town.json'), 'v1')
    changed('maps/town.json')
    fs.writeFileSync(path.join(dir, 'maps/town.json'), 'v2')
    changed('maps/town.json')
    changed('.git/index')
    changed('maps/.town.json.123.tmp')
    changed('maps/deep/er/x.json')
    changed('maps/deep')
    changed('code/.git/x.ts')
    await new Promise((r) => setTimeout(r, 80))
    expect(sent).toEqual([['maps/town.json', versionOf(Buffer.from('v2'))]])
    // The same version again (an app touching the file): not sent again.
    changed('maps/town.json')
    fs.rmSync(path.join(dir, 'game.js'), { force: true })
    changed('game.js')
    await new Promise((r) => setTimeout(r, 80))
    expect(sent).toEqual([['maps/town.json', versionOf(Buffer.from('v2'))], ['game.js', null]])
    // The code is in folders of any depth.
    fs.mkdirSync(path.join(dir, 'code/ai/path'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'code/ai/path/find.ts'), 'v1')
    fs.mkdirSync(path.join(dir, 'actors/foes'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'actors/foes/notes.md'), 'n')
    for (const p of ['code/ai/path/find.ts', 'actors/foes/notes.md', 'code/ai/path', 'actors/gone/deep']) changed(p)
    await new Promise((r) => setTimeout(r, 80))
    expect(sent.slice(2)).toEqual([['code/ai/path/find.ts', versionOf(Buffer.from('v1'))]])
    // So are its folders, there or gone, whatever the disk says of what they hold.
    expect(folders.sort()).toEqual(['actors/gone/deep', 'code/ai/path'])
    // A group's folder renamed whole is heard of alone: its files are sent.
    fs.mkdirSync(path.join(dir, 'sprites/farm'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'sprites/farm/cow.png'), 'v1')
    changed('sprites/farm')
    await new Promise((r) => setTimeout(r, 160))
    expect(sent.slice(3)).toEqual([['sprites/farm/cow.png', versionOf(Buffer.from('v1'))]])
    // So is one put in the trash, then put back as it was: a group's, or a whole folder of files.
    for (const folder of ['sprites/farm', 'sprites/farm', 'sprites']) {
      fs.renameSync(path.join(dir, folder), path.join(dir, 'trash'))
      changed(folder)
      await new Promise((r) => setTimeout(r, 80))
      fs.renameSync(path.join(dir, 'trash'), path.join(dir, folder))
      changed(folder)
      await new Promise((r) => setTimeout(r, 160))
    }
    const back = ['sprites/farm/cow.png', versionOf(Buffer.from('v1'))]
    expect(sent.slice(4)).toEqual([['sprites/farm', null], back, ['sprites/farm', null], back, ['sprites', null], back])
  })

  it('hears the game folder change on disk', async () => {
    const server = serve({ 'sounds/jump.json': '{}' })
    try {
      // The watcher starts listening a moment after it is made.
      await new Promise((r) => setTimeout(r, 100))
      fs.writeFileSync(path.join(dir, 'sounds/jump.json'), '{"texture":"glass"}')
      const expected = { event: 'lucarne:change', path: 'sounds/jump.json', version: versionOf(Buffer.from('{"texture":"glass"}')) }
      const heard = () => server.sent.some((e) => e.path === expected.path && e.version === expected.version)
      for (let i = 0; i < 40 && !heard(); i++) await new Promise((r) => setTimeout(r, 50))
      expect(server.sent).toContainEqual(expected)
    } finally {
      server.close()
    }
  })
})
