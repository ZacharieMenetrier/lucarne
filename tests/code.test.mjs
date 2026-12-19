// The Code page's logic: new files, class names, actors renamed in the maps, and errors of
// game.js found in the game's own files through the source map.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DRAWING, drawingLists, fileLabel, fileUri, groupOf, isCodeFile, mapStack, newFileText, pathInRoot, shaderNameError } from '../editor/src/code/code.ts'
import { EditorState } from '@codemirror/state'
import { getIndentation } from '@codemirror/language'
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight'
import { glsl } from '../editor/src/code/glsl.ts'
import { className } from '../server/names.mjs'
import { parseShader } from '../server/shaders.mjs'
import { newMap } from '../editor/src/map.ts'
import { World } from '../editor/src/world/world.ts'
import { gameBuilder } from '../server/build.mjs'
import { writeGameTypes } from '../server/gametypes.mjs'

describe('the Code page', () => {
  it('sends valid workspace and document URIs on Windows and macOS', () => {
    expect(fileUri('E:\\Game')).toBe('file:///E:/Game')
    expect(fileUri('E:\\')).toBe('file:///E:/')
    expect(fileUri('E:\\Å game #1', 'code/hero.ts')).toBe('file:///E:/%C3%85%20game%20%231/code/hero.ts')
    expect(fileUri('\\\\server\\Share\\My game', 'code/hero.ts')).toBe('file://server/Share/My%20game/code/hero.ts')
    expect(fileUri('/Users/ana/My %20 game', 'code/hero.ts')).toBe('file:///Users/ana/My%20%2520%20game/code/hero.ts')
    expect(fileUri('/Users/ana/my game/', 'game.ts')).toBe('file:///Users/ana/my%20game/game.ts')
  })

  it('maps TypeScript URIs back to files inside the game', () => {
    expect(pathInRoot('E:\\Game', 'file:///e%3A/Game/code/hero.ts')).toBe('code/hero.ts')
    expect(pathInRoot('E:\\', 'file:///e:/code/hero.ts')).toBe('code/hero.ts')
    expect(pathInRoot('E:\\Game', 'file:///E:/Game%20Backup/code/hero.ts')).toBeNull()
    expect(pathInRoot('E:\\Game', 'file:///E:/Other/code/hero.ts')).toBeNull()
    expect(pathInRoot('\\\\server\\Share\\Game', 'file://SERVER/Share/Game/code/hero.ts')).toBe('code/hero.ts')
    expect(pathInRoot('/Users/ana/Game', 'file:///Users/ana/Game/code/a%20b.ts')).toBe('code/a b.ts')
    expect(pathInRoot('/Users/ana/Game', 'file:///Users/ana/Game/code/%zz.ts')).toBeNull()
    expect(pathInRoot('/Users/ana/Game', 'file:///Users/ana/Game/code%2Fhero.ts')).toBeNull()
  })

  it('makes new files with only what makes them valid', () => {
    expect(newFileText('actors/big-slime.ts')).toBe("import { Actor } from 'lucarne'\n\nexport default class BigSlime extends Actor {}\n")
    expect(newFileText('services/hud.ts')).toBe("import { Service } from 'lucarne'\n\nexport default class Hud extends Service {}\n")
    expect(newFileText('code/ai/path.ts')).toBe('')
    expect(className('big_slime')).toBe('BigSlime')
    expect(className('level2')).toBe('Level2')
  })

  it('colors a shader as GLSL, and indents inside its braces', () => {
    const code = ['/* Two', '   lines. */', 'uniform float density = .5; // why', 'vec4 draw(vec2 at) {', '  return picture(at).rgba;', '}'].join('\n')
    const names = tagHighlighter([
      { tag: t.comment, class: 'comment' },
      { tag: t.keyword, class: 'keyword' },
      { tag: t.typeName, class: 'type' },
      { tag: t.number, class: 'number' },
      { tag: t.function(t.variableName), class: 'call' },
      { tag: t.propertyName, class: 'field' },
    ])
    const found = []
    highlightTree(glsl.parser.parse(code), names, (from, to, kind) => found.push(`${kind} ${code.slice(from, to)}`))
    expect(found).toEqual([
      'comment /* Two',
      'comment    lines. */',
      'keyword uniform',
      'type float',
      'number .5',
      'comment // why',
      'type vec4',
      'call draw',
      'type vec2',
      'keyword return',
      'call picture',
      'field .rgba',
    ])
    const state = EditorState.create({ doc: code, extensions: [glsl] })
    expect([5, 6].map((line) => getIndentation(state, state.doc.line(line).from))).toEqual([2, 0])
  })

  it('makes a shader that draws the art as it is, under a name nothing has', () => {
    expect(parseShader('flash', newFileText('shaders/flash.glsl')).errors).toEqual([])
    const taken = (name) => name === 'smoke'
    expect(shaderNameError('flash', taken)).toBeNull()
    expect(['smoke', 'sprite', 'fill', 'text', 'lucarne', 'My Flash', ''].filter((n) => shaderNameError(n, taken) === null)).toEqual([])
  })

  it("always lists the pipeline and the base shaders under Render, the engine's until the game has its own", () => {
    const rows = (files) => drawingLists(files).map((s) => [s.title, s.rows.map((r) => [r.path, r.owner])])
    expect(rows(['actors/hero.ts'])).toEqual([
      ['Pipeline', [['lucarne/render.ts', 'base']]],
      ['Base shaders', [['lucarne/shaders/sprite.glsl', 'base'], ['lucarne/shaders/fill.glsl', 'base'], ['lucarne/shaders/text.glsl', 'base']]],
      ['Shaders', []],
    ])
    // The engine's file open is among the page's files: it is no shader of the game's.
    expect(rows(['render.ts', 'shaders/smoke.glsl', 'shaders/fill.glsl', 'shaders/flash.glsl', 'lucarne/shaders/text.glsl'])).toEqual([
      ['Pipeline', [['render.ts', 'custom']]],
      ['Base shaders', [['lucarne/shaders/sprite.glsl', 'base'], ['shaders/fill.glsl', 'custom'], ['lucarne/shaders/text.glsl', 'base']]],
      ['Shaders', [['shaders/flash.glsl', null], ['shaders/smoke.glsl', null]]],
    ])
    expect(['lucarne/render.ts', 'lucarne/shaders/fill.glsl', 'render.ts'].map(groupOf)).toEqual([DRAWING, DRAWING, DRAWING])
    expect(['lucarne/render.ts', 'lucarne/shaders/fill.glsl', 'shaders/flash.glsl'].map(fileLabel)).toEqual(['render.ts', 'fill', 'flash'])
    expect(isCodeFile('lucarne/shaders/fill.glsl')).toBe(false)
  })

  it("lists the game's own pipeline and shaders under Render, the code under its folders", () => {
    expect(['render.ts', 'shaders/smoke.glsl', 'actors/hero.ts', 'code/ai/path.ts', 'services/game.ts'].map(groupOf)).toEqual([DRAWING, DRAWING, 'actors', 'code', 'services'])
    expect(['render.ts', 'shaders/smoke.glsl', 'actors/hero.ts', 'code/ai/path.ts'].map(fileLabel)).toEqual(['render.ts', 'smoke', 'hero', 'ai/path'])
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
