// The types games are checked against: lucarne.d.ts, made from runtime/index.ts, and the
// tsconfig `lucarne dev` writes. tsc runs here as it runs after every build (server/gametypes.mjs).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTypes } from '../scripts/dts.mjs'
import { ENGINE_GUIDE, ENGINE_SOURCE, ENGINE_TYPES, typeCheck, writeGameGuide, writeGameTypes } from '../server/gametypes.mjs'
import { ENGINE_AGENTS_FILE, GAME_AGENTS_FILE, GAME_CLAUDE_FILE } from '../server/layout.mjs'

let dir = ''
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

/** A game folder with these files, and the engine's tsconfig.json and lucarne.d.ts. */
async function folder(files) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-types-'))
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  await writeGameTypes(dir)
  return dir
}

describe('lucarne.d.ts', () => {
  it('is up to date with runtime/index.ts, and names no DOM type', async () => {
    expect(await makeTypes()).toBe(fs.readFileSync(ENGINE_TYPES, 'utf8'))
  }, 60000)

  it('hides every field an @internal comment is over: one comment covers one field', () => {
    // A comment documents the declaration right under it only: the fields after it, with none
    // of their own, are public. Each internal field takes its own `/** @internal */`.
    const runtime = path.join(import.meta.dirname, '..', 'runtime')
    const leaks = []
    for (const file of fs.readdirSync(runtime, { recursive: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
      const lines = fs.readFileSync(path.join(runtime, file), 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (!/^\s*\/\*\*.*@internal.*\*\/\s*$/.test(line)) return
        const field = /^\s+[\w#]+\s*[?!]?\s*[:=]/
        if (field.test(lines[i + 1] ?? '') && field.test(lines[i + 2] ?? '')) leaks.push(`${file}:${i + 3}: ${lines[i + 2].trim()}`)
      })
    }
    expect(leaks).toEqual([])
  })

  it('checks the example game with no error', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-types-'))
    fs.cpSync(path.join(import.meta.dirname, 'example-game'), dir, { recursive: true })
    await writeGameTypes(dir)
    expect(await typeCheck(dir)).toEqual([])
  }, 60000)

  it("types the game's texts and languages from texts.json", async () => {
    const d = await folder({
      'texts.json': '{ "languages": ["en", "sv"], "texts": { "Title": { "hi": { "en": "Hi $&" } }, "Shop": { "coins": { "about": "In the */ shop.", "en": "{n} coins" } } } }',
      'services/game.ts': `import { Service, languages, screen, type Language, type TextName, type Texts } from 'lucarne'
export default class Game extends Service {
  chosen: Language | null = languages[0]
  ui() {
    const player = screen.viewer
    player.text('hi')
    player.text('coins', { n: 3 })
    // @ts-expect-error: no such text
    player.text('coin')
    // @ts-expect-error: its value is missing
    player.text('coins')
    // @ts-expect-error: it has no such value
    player.text('coins', { m: 3 })
    // @ts-expect-error: it takes none
    player.text('hi', { n: 3 })
    const any: keyof Texts = 'hi' as keyof Texts
    // @ts-expect-error: one of them takes values
    player.text(any)
    player.text('hi' as TextName)
    // @ts-expect-error: not one of the game's languages
    player.language = 'de'
  }
}
`,
    })
    expect(await typeCheck(d)).toEqual([])
  }, 60000)

  it('types every declaration, and refuses what a header may not declare', async () => {
    // Each @ts-expect-error must meet an error: tsc reports one that does not.
    const d = await folder({
      'texts.json': '{ "texts": { "Talk": { "bob": { "en": "Bob" }, "coins": { "en": "{n} coins" } } } }',
      'actors/door.ts': "import { Actor } from 'lucarne'\nexport default class Door extends Actor {}\n",
      'actors/guard.ts': `import { Actor, flag, link, number, oneOf, place, spawn, players, sprite, string, text, wait, type Place, type Script, type Sprite, type TextName } from 'lucarne'
import Door from './door'

export default class Guard extends Actor.with({
  speed: number(0.5),
  name: text('bob'),
  label: string('Any words'),
  shy: flag(),
  says: text(),
  post: place(),
  mode: oneOf('idle', 'patrol'),
  door: link(Door),
  face: sprite('guard'),
}) {
  check() {
    const n: number = this.speed
    const s: string = players[0].text(this.name)
    const b: boolean = this.shy
    const w: string = this.label
    const l: TextName | null = this.says
    const p: Place | null = this.post
    const m: 'idle' | 'patrol' = this.mode
    const o: Door | null = this.door
    const f: Sprite = this.face
    // @ts-expect-error: a oneOf compared with a value outside it
    if (this.mode === 'run') return [n, s, w, b, l, p, m, o, f]
  }

  *go(): Script {
    // @ts-expect-error: a script yields waits, never numbers
    yield 5
    yield wait()
  }

  spawnOne() {
    spawn(Guard, { speed: 2, mode: 'patrol', x: 3 })
    // @ts-expect-error: no such text
    spawn(Guard, { says: 'nope' })
    // @ts-expect-error: an actor cannot give a text its values
    spawn(Guard, { says: 'coins' })
    // @ts-expect-error: spawn sets only what the header declares
    spawn(Guard, { gold: 2 })
  }
}

export class Shadowing extends Actor {
  // @ts-expect-error: a field named like an engine accessor (TS2610)
  x = 3
}

export class Old extends Actor {
  // @ts-expect-error: actors have no update()
  update() {}
}
`,
    })
    expect(await typeCheck(d)).toEqual([])
  }, 60000)

  it("names the game's tags: a tag it has not is a type error, naming the ones it has", async () => {
    const d = await folder({
      'game.json': '{ "tags": ["solid", "", "hurt"] }\n',
      'actors/slime.ts': `import { Actor, type Script, wait } from 'lucarne'
export default class Slime extends Actor.with({ box: { x: 0, y: 0, width: 4, height: 4, tag: 'solid' } }) {
  *live(): Script {
    this.occupy('hurt', null)
    this.occupy('hrut', null)
    yield wait()
  }
}
`,
    })
    expect(fs.readFileSync(path.join(d, 'lucarne', 'lucarne.d.ts'), 'utf8')).toContain("type Tag = 'solid' | 'hurt';")
    expect((await typeCheck(d)).map((e) => [e.line, e.message.split('\n')[0]])).toEqual([[5, expect.stringContaining(`'"hrut"' is not assignable to parameter of type 'Tag'`)]])
  }, 60000)

  it("names the game's tilesets: a tileset it has not is a type error", async () => {
    const d = await folder({
      'tiles/farm.png': '',
      'tiles/water.png': '',
      'tiles/water.json': '{}',
      'services/field.ts': `import { Service, setTile } from 'lucarne'
export default class Field extends Service {
  create() {
    setTile(0, 0, { tileset: 'farm', col: 3, row: 0 })
    setTile(0, 0, { tileset: 'frm', col: 3, row: 0 })
  }
}
`,
    })
    expect(fs.readFileSync(path.join(d, 'lucarne', 'lucarne.d.ts'), 'utf8')).toContain("type Tileset = 'farm' | 'water';")
    expect((await typeCheck(d)).map((e) => e.line)).toEqual([5])
  }, 60000)

  it("names the game's shaders with their values, the engine's too", async () => {
    const d = await folder({
      'shaders/smoke.glsl': 'uniform float density = 0.5;\nuniform vec4 tint;\nuniform vec2 wind;\nuniform sampler2D mask;\nvec4 draw(vec2 at) { return tint * density; }\n',
      'code/a.ts': `import { sprite, type Shaders } from 'lucarne'
export const smoke: Shaders['smoke'] = { density: 0.4, tint: '#ffffff', wind: { x: 1, y: 0 }, mask: sprite('cloud') }
export const fill: Shaders['fill'] = { color: '#ff0000' }
// @ts-expect-error: a value the shader does not have
export const wrong: Shaders['smoke']['thickness'] = 1
// @ts-expect-error: a shader the game does not have
export const none: Shaders['fog'] = {}
`,
      'code/b.ts': `import { screen, shader, sprite } from 'lucarne'
export function draw() {
  const smoke = shader('smoke').with({ density: 0.4, wind: { x: 1, y: 0 } })
  screen.rect(0, 0, 8, 8, smoke)
  screen.text('hi', 0, 0, shader('fill').with({ color: '#ff0000' }))
  screen.sprite(sprite('cloud'), smoke.with({ mask: sprite('cloud') }))
  screen.panel(sprite('cloud'), 0, 0, 20, 10, shader('sprite'))
  // @ts-expect-error: density is a number
  shader('smoke').with({ density: 'thick' })
  // @ts-expect-error: a shader the game does not have
  shader('fog')
}
`,
    })
    expect(await typeCheck(d)).toEqual([])
  }, 60000)

  it('has no DOM: a game cannot reach the browser', async () => {
    const d = await folder({ 'code/a.ts': 'export const w = document.title\n' })
    expect((await typeCheck(d)).map((e) => e.message)).toEqual([expect.stringContaining("Cannot find name 'document'")])
  }, 60000)
})

describe('what lucarne dev writes into a game folder', () => {
  it('puts the types in lucarne/, where tsconfig.json reads them', async () => {
    const d = await folder({})
    expect(fs.existsSync(path.join(d, 'lucarne', 'lucarne.d.ts'))).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(d, 'tsconfig.json'), 'utf8')).compilerOptions.paths.lucarne).toEqual(['./lucarne/lucarne.d.ts'])
  })

  it("copies the engine's shaders into lucarne/shaders/, to read, and lets one it no longer has go", async () => {
    const d = await folder({ 'lucarne/shaders/gone.glsl': 'a shader the engine no longer has\n' })
    await writeGameTypes(d)
    expect(fs.readdirSync(path.join(d, 'lucarne', 'shaders')).sort()).toEqual(['fill.glsl', 'lucarne.glsl', 'sprite.glsl', 'text.glsl'])
    expect(fs.readFileSync(path.join(d, 'lucarne', 'shaders', 'lucarne.glsl'), 'utf8')).toContain('vec4 shadowOf(vec4 c)')
  })

  it("copies the engine's pipeline into lucarne/render.ts, word for word, and types a game's own render.ts", async () => {
    const d = await folder({})
    const engine = fs.readFileSync(new URL('../runtime/render.ts', import.meta.url), 'utf8')
    expect(fs.readFileSync(path.join(d, 'lucarne', 'render.ts'), 'utf8')).toBe(engine)
    expect(JSON.parse(fs.readFileSync(path.join(d, 'tsconfig.json'), 'utf8')).include).toContain('render.ts')
    fs.writeFileSync(path.join(d, 'render.ts'), `import type { Frame } from 'lucarne'
export function render(frame: Frame) {
  const world = frame.target(frame.width + 1, frame.height + 1, 1)
  world.draw(frame.layers[0].things, { offset: { x: 0.5, y: 0 }, keep: 'opaque' })
  frame.screen.pass('fill', {})
  // @ts-expect-error: no such shader
  frame.screen.pass('fil', {})
  // @ts-expect-error: a thing shows no world
  frame.layers[0].things[0].actor
}
`)
    expect(await typeCheck(d)).toEqual([])
  }, 60000)

  it("types screen.set, frame.values and thing.values from render.ts's values; none without it", async () => {
    const actor = `import { Actor, screen } from 'lucarne'
export default class Lamp extends Actor {
  draw() {
    screen.set({ depth: 2, mood: 'storm' })
    // @ts-expect-error: not declared
    screen.set({ night: 1 })
    // @ts-expect-error: a number
    screen.set({ depth: 'deep' })
    // @ts-expect-error: one of its options
    screen.set({ mood: 'rain' })
  }
}
`
    const d = await folder({ 'actors/lamp.ts': actor })
    fs.writeFileSync(path.join(d, 'render.ts'), `import { flag, number, oneOf, type Frame } from 'lucarne'
export const values = { depth: number(0), lit: flag(false), mood: oneOf('calm', 'storm') }
export function render(frame: Frame) {
  const night: boolean = frame.values.lit
  const sorted = frame.layers[0].things.sort((a, b) => a.values.depth - b.values.depth)
  const mood: 'calm' | 'storm' = sorted[0].values.mood
  frame.screen.draw(sorted)
  void night, mood
}
`)
    await writeGameTypes(d)
    expect(await typeCheck(d)).toEqual([])
    // A render.ts that declares none, and no render.ts at all: a type error says why.
    fs.writeFileSync(path.join(d, 'actors', 'lamp.ts'), "import { Actor, screen } from 'lucarne'\nexport default class Lamp extends Actor {\n  draw() { screen.set({ depth: 2 }) }\n}\n")
    fs.writeFileSync(path.join(d, 'render.ts'), "import type { Frame } from 'lucarne'\nexport function render(frame: Frame) { frame.screen.draw(frame.ui) }\n")
    await writeGameTypes(d)
    expect((await typeCheck(d)).map((e) => e.message).join('\n')).toContain('render.ts declares no values')
    fs.rmSync(path.join(d, 'render.ts'))
    await writeGameTypes(d)
    expect((await typeCheck(d)).map((e) => e.message).join('\n')).toContain('Only a game with its own render.ts has values')
  }, 60000)

  it('copies the guide, seeds the root notes, and links to the types and release source', async () => {
    const d = await folder({ 'lucarne/docs/gone.md': 'a page the engine no longer has\n' })
    await Promise.all([writeGameGuide(d), writeGameGuide(d)])
    const pages = fs.readdirSync(ENGINE_GUIDE).filter((n) => n.endsWith('.md')).sort()
    expect(fs.readdirSync(path.join(d, 'lucarne', 'docs')).sort()).toEqual(pages)
    for (const n of pages) expect(fs.readFileSync(path.join(d, 'lucarne', 'docs', n), 'utf8')).toBe(fs.readFileSync(path.join(ENGINE_GUIDE, n), 'utf8'))
    const rules = fs.readFileSync(path.join(d, ENGINE_AGENTS_FILE), 'utf8')
    const starter = fs.readFileSync(path.join(d, GAME_AGENTS_FILE), 'utf8')
    expect(starter).toContain(`](${ENGINE_AGENTS_FILE})`)
    expect(fs.readFileSync(path.join(d, GAME_CLAUDE_FILE), 'utf8')).toBe(`@${GAME_AGENTS_FILE}\n`)
    expect(fs.existsSync(path.join(d, '.claude'))).toBe(false)
    expect(fs.existsSync(path.join(d, '.agents'))).toBe(false)
    expect(rules).toContain('[actors.md](docs/actors.md)')
    expect(rules).toContain('](lucarne.d.ts)')
    const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'))
    expect(ENGINE_SOURCE).toBe(`https://github.com/ZacharieMenetrier/lucarne/tree/v${version}`)
    expect(rules).toContain(`Lucarne ${version}.`)
    expect(rules).toContain(ENGINE_SOURCE)
    for (const [, link] of rules.matchAll(/\]\(([^)#]+)/g)) {
      if (!/^https?:/.test(link)) expect(fs.existsSync(path.resolve(d, path.dirname(ENGINE_AGENTS_FILE), link)), link).toBe(true)
    }
  })

  it('leaves root notes game-owned across starts while refreshing the generated reference', async () => {
    const d = await folder({ [GAME_AGENTS_FILE]: '# My instructions\r\n', [GAME_CLAUDE_FILE]: '# My import\n' })
    await writeGameGuide(d)
    const rulePath = path.join(d, ENGINE_AGENTS_FILE)
    const first = fs.readFileSync(rulePath, 'utf8')
    fs.writeFileSync(rulePath, 'Old reference')
    await writeGameGuide(d)
    expect(fs.readFileSync(rulePath, 'utf8')).toBe(first)
    expect(fs.readFileSync(path.join(d, GAME_AGENTS_FILE), 'utf8')).toBe('# My instructions\r\n')
    expect(fs.readFileSync(path.join(d, GAME_CLAUDE_FILE), 'utf8')).toBe('# My import\n')

    fs.unlinkSync(path.join(d, GAME_CLAUDE_FILE))
    await writeGameGuide(d)
    expect(fs.existsSync(path.join(d, GAME_CLAUDE_FILE))).toBe(false)
  })
})
