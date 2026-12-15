// The store's folder (server/store.mjs): what it lists, what it refuses, what it serves.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { lucarneStore, readStore } from '../server/store.mjs'

let root = ''
afterEach(() => root && fs.rmSync(root, { recursive: true, force: true }))

const ABOUT = JSON.stringify({ title: 'Slime', author: 'Ana', license: 'CC0-1.0' })
const SPRITE = JSON.stringify({ frameWidth: 8, frameHeight: 8, frames: [{}, {}] })

/** The start of a PNG: all that is read of one. */
function png(width, height) {
  const b = Buffer.alloc(24)
  b.writeUInt32BE(0x89504e47)
  b.writeUInt32BE(width, 16)
  b.writeUInt32BE(height, 20)
  return b
}

function store(files) {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-store-'))
  for (const [file, data] of Object.entries(files)) {
    const abs = path.join(root, 'items', file)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, data)
  }
  return root
}

/** What is wrong with one item of these files. */
async function wrong(files) {
  const { items, errors } = await readStore(store(Object.fromEntries(Object.entries(files).map(([f, d]) => [`it/${f}`, d]))))
  fs.rmSync(root, { recursive: true, force: true })
  expect(items).toEqual([])
  return errors.join('\n')
}

describe('a store', () => {
  it('lists its items and their files, without what the editor writes in any game', async () => {
    const dir = store({
      'slime/item.json': ABOUT, 'slime/game.json': '{}', 'slime/palette.json': '{}', 'slime/board.json': '{}', 'slime/lucarne/lucarne.d.ts': '', 'slime/.claude/x': '',
      'slime/sprites/slime.png': png(16, 8), 'slime/sprites/slime.json': SPRITE, 'slime/sounds/hop.json': '{}',
    })
    expect(await readStore(dir)).toEqual({
      items: [{ name: 'slime', title: 'Slime', author: 'Ana', license: 'CC0-1.0', files: ['game.json', 'sounds/hop.json', 'sprites/slime.json', 'sprites/slime.png'] }],
      errors: [],
    })
  })

  it('says what is wrong with an item, and leaves it out', async () => {
    const sound = { 'sounds/hop.json': '{}' }
    expect(await wrong(sound)).toBe('it: no item.json.')
    expect(await wrong({ 'item.json': '{ "title": "A" }', ...sound })).toContain('needs its "author"')
    expect(await wrong({ 'item.json': JSON.stringify({ title: 'A\nB', author: 'C', license: 'CC0-1.0' }), ...sound })).toContain('a line of text')
    expect(await wrong({ 'item.json': JSON.stringify({ title: 'A', author: 'B', license: 'GPL' }), ...sound })).toContain('CC0-1.0 or CC-BY-4.0')
    expect(await wrong({ 'item.json': ABOUT })).toContain('nothing in it')
    expect(await wrong({ 'item.json': ABOUT, ...sound, 'actors/slime.ts': '' })).toContain('actors is no file of an item')
    expect(await wrong({ 'item.json': ABOUT, 'sounds/hop.json': '{' })).toContain('could not be read')
    expect(await wrong({ 'item.json': ABOUT, 'sounds/My Hop.json': '{}' })).toContain('is no file of an item')
    expect(await wrong({ 'item.json': ABOUT, 'sprites/slime.json': SPRITE })).toContain('comes without sprites/slime.png')
    expect(await wrong({ 'item.json': ABOUT, 'sprites/slime.json': SPRITE, 'sprites/slime.png': 'a picture, says its name' })).toContain('is no PNG')
    expect(await wrong({ 'item.json': ABOUT, 'sprites/slime.json': SPRITE, 'sprites/slime.png': png(8, 8) })).toContain('is 8 × 8, its frames make 16 × 8')
  })

  it('is refused when it has no items folder', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-store-'))
    await expect(readStore(root)).rejects.toThrow('it is no store')
  })

  it('serves its index and the files it lists, and nothing else', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{"a":1}' })
    fs.writeFileSync(path.join(dir, 'secret'), 'secret')
    let handler
    lucarneStore(dir).configureServer({ middlewares: { use: (_, fn) => (handler = fn) }, config: { logger: { error() {} } } })
    const get = async (url) => {
      const res = { statusCode: 200, setHeader() {}, end(body) { this.body = String(body) } }
      await handler({ url }, res)
      return [res.statusCode, res.body]
    }
    expect(JSON.parse((await get('/index.json'))[1]).items[0].name).toBe('slime')
    expect(await get('/items/slime/sounds/hop.json')).toEqual([200, '{"a":1}'])
    for (const url of ['/secret', '/items/slime/item.json', '/items/slime/../../secret', '/items/slime/..%2f..%2fsecret']) expect((await get(url))[0]).toBe(404)
  })
})

it("the sample store's items are all right", async () => {
  const { items, errors } = await readStore(path.join(import.meta.dirname, 'example-store'))
  expect(errors).toEqual([])
  expect(items.map((i) => i.name)).toEqual(['gem', 'menu-sounds', 'slime'])
})
