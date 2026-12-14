// The Code page's logic: new files, class names, actors renamed in the maps, and errors of
// game.js found in the game's own files through the source map.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DRAWING, fileLabel, groupOf, isCodeFile, mapStack, newFileText } from '../editor/src/code/code.ts'
import { className } from '../server/names.mjs'
import { newMap } from '../editor/src/map.ts'
import { World } from '../editor/src/world/world.ts'
import { gameBuilder } from '../server/build.mjs'
import { writeGameTypes } from '../server/gametypes.mjs'

describe('the Code page', () => {
  it('makes new files with only what makes them valid', () => {
    expect(newFileText('actors/big-slime.ts')).toBe("import { Actor } from 'lucarne'\n\nexport default class BigSlime extends Actor {}\n")
    expect(newFileText('services/hud.ts')).toBe("import { Service } from 'lucarne'\n\nexport default class Hud extends Service {}\n")
    expect(newFileText('code/ai/path.ts')).toBe('')
    expect(className('big_slime')).toBe('BigSlime')
    expect(className('level2')).toBe('Level2')
  })

  it("lists the game's own pipeline and shaders under Drawing, the code under its folders", () => {
    expect(['render.ts', 'shaders/smoke.glsl', 'actors/hero.ts', 'code/ai/path.ts', 'services/game.ts'].map(groupOf)).toEqual([DRAWING, DRAWING, 'actors', 'code', 'services'])
    expect(['render.ts', 'shaders/smoke.glsl', 'actors/hero.ts', 'code/ai/path.ts'].map(fileLabel)).toEqual(['render.ts', 'shaders/smoke.glsl', 'hero', 'ai/path'])
    expect(isCodeFile('render.ts') && isCodeFile('shaders/smoke.glsl')).toBe(true)
    expect([isCodeFile('lucarne/render.ts'), isCodeFile('shaders/a/b.glsl'), isCodeFile('sprites/hero.png')]).toEqual([false, false, false])
  })

  it('renames an actor in every map that places it, undo included', () => {
    const w = new World()
    w.tileSize = 16
    w.screen = { columns: 4, rows: 2 }
    const a = newMap('a', 0, 0, 8, 4)
    const b = newMap('b', 8, 0, 8, 4)
    a.actors.push({ actor: 'slime', id: 'aaaaaaaa', x: 8, y: 16, values: {} }, { actor: 'hero', id: 'bbbbbbbb', x: 24, y: 16, values: {} })
    b.actors.push({ actor: 'slime', id: 'cccccccc', x: 8, y: 16, values: {} })
    w.addMap(a)
    w.addMap(b)
    expect(w.placedCount('slime')).toBe(2)
    expect(w.renameActor('slime', 'big-slime').sort()).toEqual(['a', 'b'])
    expect(w.maps.get('a').actors.map((t) => t.actor)).toEqual(['big-slime', 'hero'])
    expect(w.placedCount('slime')).toBe(0)
  })

  it('finds where an error of game.js happened, through the source map', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-code-'))
    try {
      fs.mkdirSync(path.join(dir, 'actors'))
      fs.writeFileSync(path.join(dir, 'actors/hero.ts'), "import { Actor } from 'lucarne'\n\nexport default class Hero extends Actor {\n  fail(): number {\n    throw new Error('oops')\n  }\n}\n")
      await writeGameTypes(dir)
      const b = gameBuilder(dir, { info() {}, error() {} })
      await b.build()
      const code = fs.readFileSync(path.join(dir, 'game.js'), 'utf8').split('\n')
      const line = code.findIndex((l) => l.includes("throw new Error"))
      const col = code[line].indexOf('throw') + 1
      const stack = `Error: oops\n    at Hero.fail (blob:http://localhost:5173/8c2f:${line + 1}:${col})\n    at run (http://localhost:5173/runtime/scripts.ts:120:5)`
      expect(mapStack(stack, b.sourceMap())).toEqual([{ file: 'actors/hero.ts', line: 5, col: 5 }])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 60000)
})
