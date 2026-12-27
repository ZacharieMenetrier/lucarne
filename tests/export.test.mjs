// The web build and the apps that hold it (server/export.mjs): the server's, run by node.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { gameBuilder } from '../server/build.mjs'
import { exportGame as exportWith, lastBuild as lastWith } from '../server/export.mjs'
import { writeGameTypes } from '../server/gametypes.mjs'
import { ELECTRON_FILE } from '../server/linux.mjs'
import { gameIn } from '../server/packed.mjs'
import { unzip as entriesOf, zipOf } from '../server/zip.mjs'
import { newFolder, writeFiles } from './folders.mjs'

const quiet = { info() {}, error() {} }
let root = ''

/** Builds a game, its key and its Linux player kept with it rather than in the person's own folder. */
function exportGame(dir, builder, platform = 'web') {
  // A player already there: a test downloads nothing.
  fs.mkdirSync(path.join(root, 'players'), { recursive: true })
  fs.writeFileSync(path.join(root, 'players', ELECTRON_FILE), zlib.gzipSync('electron'))
  return exportWith(dir, builder, platform, path.join(root, 'keys'), path.join(root, 'players'))
}
const lastBuild = (dir) => lastWith(dir, path.join(root, 'keys'))
/** Every file of a zip, by path. */
const unzip = (zip) => new Map(entriesOf(zip))

/** A game folder named `name`, with these files. */
async function game(files, name = 'my-game') {
  root = newFolder()
  const dir = path.join(root, name)
  writeFiles(dir, files)
  await writeGameTypes(dir)
  return dir
}

const HERO = "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n"
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

describe('zip', () => {
  it('gives back every file as it was, deflated or stored', () => {
    const text = Buffer.from('hello '.repeat(200))
    const random = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 97 + 13) % 256))
    const files = unzip(zipOf([['a.txt', text], ['dir/b.bin', random], ['empty', Buffer.alloc(0)]]))
    expect([...files.keys()]).toEqual(['a.txt', 'dir/b.bin', 'empty'])
    expect(files.get('a.txt').equals(text)).toBe(true)
    expect(files.get('dir/b.bin').equals(random)).toBe(true)
    expect(files.get('empty').length).toBe(0)
  })
})

describe('the web build', () => {
  it('holds the player and the game files the engine plays, nothing of the editor or the sources', async () => {
    const dir = await game({
      'game.json': '{ "columns": 10, "rows": 9 }',
      'palette.json': '{ "colors": ["#000000", "#ffffff"] }',
      'board.json': '{}',
      'actors/hero.ts': HERO,
      'sprites/hero.png': PNG,
      'sprites/hero.json': '{ "version": 1 }',
      'sprites/notes.txt': 'not a sprite',
      'maps/town.json': '{}',
      'shaders/smoke.glsl': 'vec4 draw(vec2 at) { return vec4(1.0); }\n',
    })
    const builder = gameBuilder(dir, quiet)
    await exportGame(dir, builder)
    await exportGame(dir, builder, 'android')
    await exportGame(dir, builder, 'windows')
    await exportGame(dir, builder, 'mac')
    const result = await exportGame(dir, builder, 'linux')
    expect(result).toMatchObject({
      ok: true,
      zip: { path: 'build/my-game.zip' },
      aab: { path: 'build/my-game.aab' },
      exe: { path: 'build/my-game.exe' },
      'app.zip': { path: 'build/my-game.app.zip' },
      sh: { path: 'build/my-game.sh' },
    })
    expect(await lastBuild(dir)).toEqual({ zip: result.zip, apk: result.apk, aab: result.aab, exe: result.exe, 'app.zip': result['app.zip'], sh: result.sh })
    expect(result.apk).toEqual({ path: 'build/my-game.apk', size: fs.statSync(path.join(dir, 'build/my-game.apk')).size, time: expect.any(Number), key: path.join(root, 'keys', 'lucarne.my_game.pem') })
    expect(fs.existsSync(result.apk.key)).toBe(true)
    // build/ keeps itself out of git: nothing to add to the game's .gitignore.
    expect(fs.readFileSync(path.join(dir, 'build/.gitignore'), 'utf8')).toBe('*\n')

    const files = unzip(fs.readFileSync(path.join(dir, 'build/my-game.zip')))
    const index = files.get('index.html').toString('utf8')
    expect(index).toContain('<title>my-game</title>')
    const script = /src="\.\/(assets\/player-[^"]+\.js)"/.exec(index)?.[1]
    expect(script && files.has(script)).toBe(true)
    // The engine's instruments come with the player.
    expect([...files.keys()].some((f) => /^assets\/snare-.+\.wav$/.test(f))).toBe(true)

    const inGame = [...files.keys()].filter((f) => f.startsWith('game/')).sort()
    expect(inGame).toEqual(['game/files.json', 'game/game.js', 'game/game.json', 'game/maps/town.json', 'game/palette.json', 'game/shaders/smoke.glsl', 'game/sprites/hero.json', 'game/sprites/hero.png'])
    // The Android app plays these very files, from a phone's file or from Google Play's.
    const app = unzip(fs.readFileSync(path.join(dir, 'build/my-game.apk')))
    const bundle = unzip(fs.readFileSync(path.join(dir, 'build/my-game.aab')))
    // So does the Windows app, in a window the shape of the game's screen.
    const exe = gameIn(fs.readFileSync(path.join(dir, 'build/my-game.exe')))
    expect(exe).toMatchObject({ name: 'my-game', id: 'lucarne.my_game', width: 160, height: 144 })
    expect([...exe.files.keys()]).toEqual([...files.keys()])
    // The Mac app too, in a file of its own.
    const mac = gameIn(unzip(fs.readFileSync(path.join(dir, 'build/my-game.app.zip'))).get('my-game.app/Contents/Resources/game'))
    expect(mac).toMatchObject({ name: 'my-game', id: 'lucarne.my-game', width: 160, height: 144 })
    expect([...mac.files.keys()]).toEqual([...files.keys()])
    // And the Linux app, with the picture of its window's icon.
    const sh = gameIn(fs.readFileSync(path.join(dir, 'build/my-game.sh')))
    expect(sh).toMatchObject({ name: 'my-game', id: 'lucarne.my_game', width: 160, height: 144 })
    expect([...sh.files.keys()]).toEqual([...files.keys(), 'icon.png'])
    for (const [file, data] of files) {
      expect(app.get(`assets/web/${file}`)?.equals(data), file).toBe(true)
      expect(bundle.get(`base/assets/web/${file}`)?.equals(data), file).toBe(true)
      expect(exe.files.get(file)?.equals(data), file).toBe(true)
      expect(mac.files.get(file)?.equals(data), file).toBe(true)
      expect(sh.files.get(file)?.equals(data), file).toBe(true)
    }
    expect(files.get('game/sprites/hero.png').equals(PNG)).toBe(true)
    expect(files.get('game/game.js').toString('utf8')).toBe(fs.readFileSync(path.join(dir, 'game.js'), 'utf8'))
    expect(JSON.parse(files.get('game/files.json').toString('utf8'))).toEqual({
      name: 'my-game',
      files: { '': ['game.json', 'palette.json', 'game.js'], shaders: ['smoke.glsl'], sprites: ['hero.json', 'hero.png'], maps: ['town.json'] },
    })
  })

  it('is named after any folder, without the files named as nothing of the editor may be', async () => {
    const files = { 'palette.json': '{ "colors": [] }', 'actors/hero.ts': HERO, 'sprites/hero.png': PNG, 'sprites/hero.license.txt': 'by Ana', 'sprites/hero copy #2.png': PNG }
    const dir = await game(files, 'Cash $& Co')
    const { zip } = await exportGame(dir, gameBuilder(dir, quiet))
    const built = unzip(fs.readFileSync(path.join(dir, zip.path)))
    expect(built.get('index.html').toString('utf8')).toContain('<title>Cash $&amp; Co</title>')
    expect([...built.keys()].filter((f) => f.startsWith('game/sprites/'))).toEqual(['game/sprites/hero.license.txt', 'game/sprites/hero.png'])
    expect(JSON.parse(built.get('game/files.json').toString('utf8')).files.sprites).toEqual(['hero.license.txt', 'hero.png'])
  })

  it('holds what is in groups, and is refused when two of them have one name', async () => {
    const dir = await game({ 'palette.json': '{ "colors": [] }', 'actors/hero.ts': HERO, 'sprites/farm/cow.png': PNG, 'sprites/hero.png': PNG, 'sounds/farm/moo.json': '{}' })
    const { zip } = await exportGame(dir, gameBuilder(dir, quiet))
    const built = unzip(fs.readFileSync(path.join(dir, zip.path)))
    expect(built.get('game/sprites/farm/cow.png').equals(PNG)).toBe(true)
    expect(JSON.parse(built.get('game/files.json').toString('utf8')).files).toMatchObject({ sprites: ['hero.png', 'farm/cow.png'], sounds: ['farm/moo.json'] })
    fs.mkdirSync(path.join(dir, 'sprites/zoo'))
    fs.writeFileSync(path.join(dir, 'sprites/zoo/cow.png'), PNG)
    const refused = await exportGame(dir, gameBuilder(dir, quiet))
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('sprites/farm/cow.png and sprites/zoo/cow.png have the same name') })
    fs.rmSync(path.join(dir, 'sprites/zoo'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'sounds/moo.json'), '{}')
    expect((await exportGame(dir, gameBuilder(dir, quiet))).error).toContain('sounds/moo.json and sounds/farm/moo.json have the same name')
  })

  it('is refused while the code has type errors, and keeps the build before', async () => {
    const dir = await game({ 'palette.json': '{ "colors": [] }', 'actors/hero.ts': HERO })
    const first = await exportGame(dir, gameBuilder(dir, quiet))
    expect(first.ok).toBe(true)
    fs.writeFileSync(path.join(dir, 'actors/hero.ts'), `${HERO}const n: number = 'x'\n`)
    const result = await exportGame(dir, gameBuilder(dir, quiet))
    expect(result.ok).toBe(false)
    expect(result.typeErrors).toEqual([expect.objectContaining({ file: 'actors/hero.ts', line: 3 })])
    expect(await lastBuild(dir)).toEqual({ zip: first.zip, apk: null, aab: null, exe: null, 'app.zip': null, sh: null })
  })

  it('builds only the selected platform', async () => {
    const dir = await game({ 'palette.json': '{ "colors": [] }', 'actors/hero.ts': HERO })
    const builder = gameBuilder(dir, quiet)
    const web = await exportGame(dir, builder, 'web')
    expect(web).toEqual({
      ok: true, zip: expect.objectContaining({ path: 'build/my-game.zip' }), apk: null, aab: null, exe: null, 'app.zip': null, sh: null,
    })
    const windows = await exportGame(dir, builder, 'windows')
    expect(windows).toEqual({
      ok: true, zip: web.zip, apk: null, aab: null, exe: expect.objectContaining({ path: 'build/my-game.exe' }), 'app.zip': null, sh: null,
    })
    // The signing key is first made by an Android build.
    expect(fs.existsSync(path.join(root, 'keys'))).toBe(false)
    const app = await exportGame(dir, builder, 'android')
    expect(app).toEqual({
      ok: true,
      zip: web.zip,
      apk: expect.objectContaining({ path: 'build/my-game.apk' }),
      aab: expect.objectContaining({ path: 'build/my-game.aab' }),
      exe: windows.exe,
      'app.zip': null,
      sh: null,
    })
    const mac = await exportGame(dir, builder, 'mac')
    expect(mac).toEqual({ ...app, 'app.zip': expect.objectContaining({ path: 'build/my-game.app.zip' }) })
    const linux = await exportGame(dir, builder, 'linux')
    expect(linux).toEqual({ ...mac, sh: expect.objectContaining({ path: 'build/my-game.sh' }) })
  })

  it('is refused without code', async () => {
    const dir = await game({ 'palette.json': '{ "colors": [] }' })
    const result = await exportGame(dir, gameBuilder(dir, quiet))
    expect(result).toEqual({ ok: false, error: expect.stringContaining('no code') })
    expect(await lastBuild(dir)).toEqual({ zip: null, apk: null, aab: null, exe: null, 'app.zip': null, sh: null })
  })
})
