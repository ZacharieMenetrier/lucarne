// The types games are checked against: lucarne.d.ts, made from runtime/index.ts, and the
// tsconfig `lucarne dev` writes. tsc runs here as it runs after every build (server/gametypes.mjs).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTypes } from '../scripts/dts.mjs'
import { ENGINE_TYPES, typeCheck, writeGameTypes } from '../server/gametypes.mjs'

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

  it('checks the example game with no error', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-types-'))
    fs.cpSync(path.join(import.meta.dirname, 'example-game'), dir, { recursive: true })
    await writeGameTypes(dir)
    expect(await typeCheck(dir)).toEqual([])
  }, 60000)

  it('types every declaration, and refuses what the brief says it refuses', async () => {
    // Each @ts-expect-error must meet an error: tsc reports one that does not.
    const d = await folder({
      'actors/door.ts': "import { Actor } from 'lucarne'\nexport default class Door extends Actor {}\n",
      'actors/guard.ts': `import { Actor, flag, lines, link, number, oneOf, place, spawn, sprite, text, wait, type Place, type Script, type Sprite } from 'lucarne'
import Door from './door'

export default class Guard extends Actor.with({
  speed: number(0.5),
  name: text('Bob'),
  shy: flag(),
  says: lines('Halt!'),
  post: place(),
  mode: oneOf('idle', 'patrol'),
  door: link(Door),
  face: sprite('guard'),
}) {
  check() {
    const n: number = this.speed
    const s: string = this.name
    const b: boolean = this.shy
    const l: string[] = this.says
    const p: Place | null = this.post
    const m: 'idle' | 'patrol' = this.mode
    const o: Door | null = this.door
    const f: Sprite = this.face
    // @ts-expect-error: a oneOf compared with a value outside it
    if (this.mode === 'run') return [n, s, b, l, p, m, o, f]
  }

  *go(): Script {
    // @ts-expect-error: a script yields waits, never numbers
    yield 5
    yield wait()
  }

  spawnOne() {
    spawn(Guard, { speed: 2, mode: 'patrol', x: 3 })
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
    expect(fs.readFileSync(path.join(d, 'lucarne.d.ts'), 'utf8')).toContain("type Tag = 'solid' | 'hurt';")
    expect((await typeCheck(d)).map((e) => [e.line, e.message.split('\n')[0]])).toEqual([[5, expect.stringContaining(`'"hrut"' is not assignable to parameter of type 'Tag'`)]])
  }, 60000)

  it('has no DOM: a game cannot reach the browser', async () => {
    const d = await folder({ 'code/a.ts': 'export const w = document.title\n' })
    expect((await typeCheck(d)).map((e) => e.message)).toEqual([expect.stringContaining("Cannot find name 'document'")])
  }, 60000)
})
