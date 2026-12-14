// The web build (server/export.mjs): the server's, run by node.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { gameBuilder } from '../server/build.mjs'
import { exportGame, lastBuild, zipOf } from '../server/export.mjs'
import { writeGameTypes } from '../server/gametypes.mjs'

const quiet = { info() {}, error() {} }
let root = ''

/** A game folder named `name`, with these files. */
async function game(files, name = 'my-game') {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-export-'))
  const dir = path.join(root, name)
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), data)
  }
  await writeGameTypes(dir)
  return dir
}

/** Every file of a zip, by path, read from its central directory. */
function unzip(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const files = new Map()
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50)
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const body = zip.subarray(start, start + size)
    files.set(name, method === 8 ? zlib.inflateRawSync(body) : body)
    at += 46 + nameLength
  }
  return files
}

const HERO = "import { Actor } from 'lucarne'\nexport default class Hero extends Actor {}\n"
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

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
    const result = await exportGame(dir, gameBuilder(dir, quiet))
    expect(result).toMatchObject({ ok: true, path: 'build/my-game.zip' })
    expect(await lastBuild(dir)).toEqual({ path: result.path, size: result.size, time: result.time })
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
    expect(files.get('game/sprites/hero.png').equals(PNG)).toBe(true)
    expect(files.get('game/game.js').toString('utf8')).toBe(fs.readFileSync(path.join(dir, 'game.js'), 'utf8'))
    expect(JSON.parse(files.get('game/files.json').toString('utf8'))).toEqual({
      name: 'my-game',
      files: { '': ['game.json', 'palette.json', 'game.js'], shaders: ['smoke.glsl'], sprites: ['hero.json', 'hero.png'], maps: ['town.json'] },
    })
  })

  it('is refused while the code has type errors, and keeps the build before', async () => {
    const dir = await game({ 'palette.json': '{ "colors": [] }', 'actors/hero.ts': HERO })
    const first = await exportGame(dir, gameBuilder(dir, quiet))
    expect(first.ok).toBe(true)
    fs.writeFileSync(path.join(dir, 'actors/hero.ts'), `${HERO}const n: number = 'x'\n`)
    const result = await exportGame(dir, gameBuilder(dir, quiet))
    expect(result.ok).toBe(false)
    expect(result.typeErrors).toEqual([expect.objectContaining({ file: 'actors/hero.ts', line: 3 })])
    expect(await lastBuild(dir)).toEqual({ path: first.path, size: first.size, time: first.time })
  })

  it('is refused without code', async () => {
    const dir = await game({ 'palette.json': '{ "colors": [] }' })
    const result = await exportGame(dir, gameBuilder(dir, quiet))
    expect(result).toEqual({ ok: false, error: expect.stringContaining('no code') })
    expect(await lastBuild(dir)).toBe(null)
  })
})
