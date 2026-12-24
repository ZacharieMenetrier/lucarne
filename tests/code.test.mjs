// The Code page's logic: new files, class names, actors renamed in the maps, and errors of
// game.js found in the game's own files through the source map.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { actorOfFile, codeTree, droppedIn, fileUri, foldersOf, isCodeFile, mapStack, movedFiles, moveImports, newFileText, outermost, pathError, pathInRoot, takenOver, titleOf, typedPath } from '../editor/src/code/code.ts'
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
    expect(newFileText('actors/enemies/forest/slime.ts')).toContain('class Slime extends Actor')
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

  it('makes a shader that draws the art as it is', () => {
    expect(parseShader('flash', newFileText('shaders/ui/flash.glsl')).errors).toEqual([])
  })

  /** The tree as lines: each row indented, a file with the path it opens, and the engine's marked. */
  const lines = (f, pad = '') => [
    ...f.folders.flatMap((c) => [`${pad}${c.name}/`, ...lines(c, `${pad}  `)]),
    ...f.files.map((c) => `${pad}${c.name} ${c.path}${c.base ? ' base' : ''}`),
  ]

  it("always lists the folders, the pipeline and the base shaders, the engine's until the game has its own", () => {
    expect(lines(codeTree([]))).toEqual([
      'services/',
      'actors/',
      'code/',
      'shaders/',
      '  fill.glsl lucarne/shaders/fill.glsl base',
      '  sprite.glsl lucarne/shaders/sprite.glsl base',
      '  text.glsl lucarne/shaders/text.glsl base',
      'render.ts lucarne/render.ts base',
    ])
    // The engine's files open are among the page's files: they are no files of the game's.
    expect(lines(codeTree(['render.ts', 'shaders/smoke.glsl', 'shaders/fill.glsl', 'lucarne/shaders/text.glsl', 'lucarne/lucarne.d.ts'])).slice(3)).toEqual([
      'shaders/',
      '  fill.glsl shaders/fill.glsl',
      '  smoke.glsl shaders/smoke.glsl',
      '  sprite.glsl lucarne/shaders/sprite.glsl base',
      '  text.glsl lucarne/shaders/text.glsl base',
      'render.ts render.ts',
    ])
  })

  it("knows a base shader replaced by its name, in whatever folder the game's is", () => {
    expect(lines(codeTree(['shaders/ui/fill.glsl', 'shaders/water/deep/foam.glsl'])).slice(3)).toEqual([
      'shaders/',
      '  ui/',
      '    fill.glsl shaders/ui/fill.glsl',
      '  water/',
      '    deep/',
      '      foam.glsl shaders/water/deep/foam.glsl',
      '  sprite.glsl lucarne/shaders/sprite.glsl base',
      '  text.glsl lucarne/shaders/text.glsl base',
      'render.ts lucarne/render.ts base',
    ])
    expect(takenOver('shaders/ui/fill.glsl')?.what).toBe('fill shader')
    expect(takenOver('shaders/ui/foam.glsl')).toBeUndefined()
  })

  it('lists the files as the game folder has them: folders in folders, first, by name', () => {
    expect(lines(codeTree(['code/util.ts', 'actors/slime.ts', 'code/ai/path/find.ts', 'code/ai/brain.ts', 'actors/hero.ts', 'services/game.ts'])).slice(0, 11)).toEqual([
      'services/',
      '  game.ts services/game.ts',
      'actors/',
      '  hero.ts actors/hero.ts',
      '  slime.ts actors/slime.ts',
      'code/',
      '  ai/',
      '    path/',
      '      find.ts code/ai/path/find.ts',
      '    brain.ts code/ai/brain.ts',
      '  util.ts code/util.ts',
    ])
    expect(['code/ai/path/find.ts', 'lucarne/shaders/fill.glsl', 'lucarne/render.ts', 'render.ts'].map(foldersOf)).toEqual([['code', 'code/ai', 'code/ai/path'], ['shaders'], [], []])
  })

  it('says a file by its folders and its name, a base one where the game would have its own', () => {
    expect(titleOf('actors/enemies/slime.ts')).toEqual({ folders: 'actors / enemies / ', name: 'slime.ts' })
    expect(titleOf('lucarne/shaders/fill.glsl')).toEqual({ folders: 'shaders / ', name: 'fill.glsl' })
    expect(titleOf('lucarne/render.ts')).toEqual({ folders: '', name: 'render.ts' })
  })

  it('knows the files of the page', () => {
    expect(isCodeFile('render.ts') && isCodeFile('shaders/smoke.glsl') && isCodeFile('shaders/a/b.glsl')).toBe(true)
    expect(isCodeFile('code/writing/story.txt')).toBe(true)
    expect(['lucarne/render.ts', 'lucarne/shaders/fill.glsl', 'shaders/a/b.txt', 'sprites/hero.png', 'actors/notes.txt', 'sprites/hero.license.txt'].some(isCodeFile)).toBe(false)
  })

  it('makes the file of the folder it is typed in, its ending or not', () => {
    const typed = (dir, name, current) => typedPath(dir, name, false, current)
    expect([typed('actors', 'slime'), typed('actors/foes', ' slime.ts '), typed('code/ai', 'path/find'), typed('code', 'story.txt'), typed('shaders/ui', 'glow')]).toEqual([
      'actors/slime.ts', 'actors/foes/slime.ts', 'code/ai/path/find.ts', 'code/story.txt', 'shaders/ui/glow.glsl',
    ])
    // Renamed without its ending, a text stays one.
    expect(typed('code', 'tale', 'code/story.txt')).toBe('code/tale.txt')
    // Another ending is not hidden behind the right one: it is refused.
    expect(typed('actors', 'notes.md')).toBe('actors/notes.md')
    expect(typedPath('actors', 'foes/forest', true)).toBe('actors/foes/forest')
    expect(newFileText('code/story.txt')).toBe('')
  })

  const has = {
    files: ['actors/enemies/big-slime.ts', 'services/menus.ts', 'code/ai/path.ts', 'shaders/water/smoke.glsl', 'lucarne/shaders/fill.glsl'],
    folders: ['actors/enemies', 'code/ai', 'shaders/water'],
  }
  const fileError = (path, current) => pathError(path, false, has, current)
  const folderError = (path, current) => pathError(path, true, has, current)

  it('refuses an actor or a shader whose name another has, in whatever folder', () => {
    expect(fileError('actors/forest/big_slime.ts')).toBe('actors/enemies/big-slime.ts has the class BigSlime already.')
    // Moved to another folder, it is itself; a service may have an actor's name.
    expect(fileError('actors/forest/big-slime.ts', 'actors/enemies/big-slime.ts')).toBeNull()
    expect(fileError('services/big-slime.ts')).toBeNull()
    expect(fileError('shaders/smoke.glsl')).toBe('shaders/water/smoke.glsl has this name already.')
    expect(fileError('shaders/smoke.glsl', 'shaders/water/smoke.glsl')).toBeNull()
    for (const bad of ['fill', 'lucarne', 'my-flash!', 'My-Flash']) expect(fileError(`shaders/ui/${bad}.glsl`), bad).not.toBeNull()
    // The game's own fill shader changes folder like any file.
    expect(fileError('shaders/ui/fill.glsl', 'shaders/fill.glsl')).toBeNull()
    for (const bad of ['actors/enemies/Slime.ts', 'actors/2d.ts', 'actors/enemies/.ts', 'actors/a//b.ts', 'actors/../b.ts', 'actors/my slime.ts', 'actors/notes.txt', 'shaders/a.ts', 'code/a.md']) expect(fileError(bad), bad).not.toBeNull()
    expect(fileError('code/ai/path.ts')).toBe('path.ts is already there.')
    expect(fileError('code/ai/Path.ts')).toBe('Path.ts is already there.')
    expect(fileError('code/ai/Path.ts', 'code/ai/path.ts')).toBeNull()
    expect(fileError('code/ai/path.txt')).toBeNull()
  })

  it('takes a folder in any of the four, under a name nothing has there', () => {
    for (const good of ['actors/npc', 'services/ui/menus', 'code/ai/Paths_2', 'shaders/ui']) expect(folderError(good), good).toBeNull()
    for (const bad of ['actors/', 'actors/my foes', 'actors/../x', 'actors//x', 'actors/enemies', 'actors/Enemies']) expect(folderError(bad), bad).not.toBeNull()
    expect(folderError('actors/foes', 'actors/enemies')).toBeNull()
    expect(folderError('actors/Enemies', 'actors/enemies')).toBeNull()
    expect(folderError('actors/enemies/in', 'actors/enemies')).not.toBeNull()
  })

  it('acts once on what is selected with its folder', () => {
    expect(outermost(['actors/foes', 'actors/foes/slime.ts', 'actors/foes-2/bat.ts', 'code/a.ts'])).toEqual(['actors/foes', 'actors/foes-2/bat.ts', 'code/a.ts'])
  })

  it('knows an actor in any folder by its name', () => {
    expect(['actors/slime.ts', 'actors/enemies/forest/slime.ts', 'services/slime.ts', 'code/slime.ts', 'actors/slime.d.ts'].map(actorOfFile)).toEqual(['slime', 'slime', null, null, null])
  })

  it('lists the empty folders too', () => {
    expect(lines(codeTree(['actors/hero.ts'], ['actors/enemies', 'actors/enemies/forest', 'code/ai'])).slice(0, 7)).toEqual([
      'services/', 'actors/', '  enemies/', '    forest/', '  hero.ts actors/hero.ts', 'code/', '  ai/',
    ])
  })

  it('drops a file or a folder in another, of the same kind', () => {
    expect(droppedIn('actors/slime.ts', 'actors/enemies/forest')).toBe('actors/enemies/forest/slime.ts')
    expect(droppedIn('actors/enemies/slime.ts', 'actors')).toBe('actors/slime.ts')
    expect(droppedIn('actors/enemies', 'actors/world')).toBe('actors/world/enemies')
    expect(droppedIn('actors/a', 'actors/ab')).toBe('actors/ab/a')
    expect(droppedIn('shaders/smoke.glsl', 'shaders/water')).toBe('shaders/water/smoke.glsl')
    // Where it is, in itself, in another kind's folder, and what never moves.
    for (const [path, into] of [['actors/slime.ts', 'actors'], ['actors/enemies', 'actors/enemies'], ['actors/enemies', 'actors/enemies/forest'], ['actors/slime.ts', 'code'], ['actors', 'actors/enemies'], ['shaders/smoke.glsl', 'shaders'], ['render.ts', 'code'], ['actors/slime.ts', '']]) {
      expect(droppedIn(path, into), `${path} in ${into}`).toBeNull()
    }
  })

  it('keeps the imports reaching what they did when files move', () => {
    const paths = new Set(['actors/hero.ts', 'actors/enemies/slime.ts', 'actors/enemies/bat.ts', 'services/story.ts', 'code/story.txt', 'code/ai/index.ts', 'code/story.ts'])
    const move = (code, file, from, to) => moveImports(code, file, paths, movedFiles(paths, from, to))
    const hero = "import Slime from './enemies/slime'\nimport type Bat from \"./enemies/bat.ts\"\nimport { Actor } from 'lucarne'\nexport { x } from '../code/ai'\nimport s from '../code/story.txt'\nconst t = '../code/story.txt'\nimport './missing'\n"
    // A folder moves: what is in it, and how it was written.
    expect(move(hero, 'actors/hero.ts', 'actors/enemies', 'actors/world/foes')).toBe(hero.replace('./enemies/slime', './world/foes/slime').replace('./enemies/bat.ts', './world/foes/bat.ts'))
    // The file itself moves.
    expect(move(hero, 'actors/hero.ts', 'actors/hero.ts', 'actors/cast/hero.ts')).toBe("import Slime from '../enemies/slime'\nimport type Bat from \"../enemies/bat.ts\"\nimport { Actor } from 'lucarne'\nexport { x } from '../../code/ai'\nimport s from '../../code/story.txt'\nconst t = '../code/story.txt'\nimport './missing'\n")
    // Both move together: they still reach each other as they did, and what is outside otherwise.
    const slime = "import Bat from './bat'\nimport Hero from '../hero'\n"
    expect(move(slime, 'actors/enemies/slime.ts', 'actors/enemies', 'actors/world/enemies')).toBe("import Bat from './bat'\nimport Hero from '../../hero'\n")
    // A text and a .ts of one name are two files; nothing moved is nothing changed.
    const story = "import text from '../code/story.txt'\nimport { x } from '../code/story'\n"
    expect(move(story, 'services/story.ts', 'code/story.txt', 'code/texts/intro.txt')).toBe(story.replace('../code/story.txt', '../code/texts/intro.txt'))
    expect(move(story, 'services/story.ts', 'actors/enemies', 'actors/foes')).toBe(story)
    expect(move(hero, 'actors/hero.ts', 'code/ai', 'code/mind')).toBe(hero.replace('../code/ai', '../code/mind'))
    expect(move(hero, 'actors/hero.ts', 'code/ai/index.ts', 'code/ai/brain.ts')).toBe(hero.replace('../code/ai', '../code/ai/brain'))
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
