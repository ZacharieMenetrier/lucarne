// The store's folder (server/store.mjs): what it lists, what it refuses, what it serves.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Readable } from 'node:stream'
import { BUILD_DIR, WORKER_DIR, buildStore, lucarneStore, readStore, takeSubmission } from '../server/store.mjs'
import { MAX_ART_SIZE } from '../server/layout.mjs'
import { MAX_BYTES, MAX_PACKED, MAX_PICTURE_BYTES, MAX_PICTURE_SIZE, MAX_THUMBNAIL_BYTES, gameSite, packItem, unpackItem } from '../server/storeformat.mjs'

let root = ''
afterEach(() => root && fs.rmSync(root, { recursive: true, force: true }))

const ABOUT = JSON.stringify({ title: 'Slime', author: 'Ana', description: 'A slime that hops.', license: 'CC0-1.0' })
const SPRITE = JSON.stringify({ frameWidth: 8, frameHeight: 8, frames: [{}, {}] })

/** The start of a PNG: all that is read of one. */
function png(width, height) {
  const b = Buffer.alloc(24)
  b.writeUInt32BE(0x89504e47)
  b.writeUInt32BE(width, 16)
  b.writeUInt32BE(height, 20)
  return b
}

/** A store of these items (by path in items/), and these games (by path in games/). */
function store(files, games = {}) {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-store-'))
  for (const [file, data] of [...Object.entries(files).map(([f, d]) => [`items/${f}`, d]), ...Object.entries(games).map(([f, d]) => [`games/${f}`, d])]) {
    const abs = path.join(root, file)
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
      'slime/item.json': ABOUT, 'slime/game.json': '{}', 'slime/palette.json': '{}', 'slime/board.json': '{}',
      'slime/lucarne/lucarne.d.ts': '', 'slime/.claude/x': '', 'slime/AGENTS.md': '', 'slime/CLAUDE.md': '@AGENTS.md\n',
      'slime/sprites/slime.png': png(16, 8), 'slime/sprites/slime.json': SPRITE, 'slime/sounds/hop.json': '{}',
    })
    expect(await readStore(dir)).toEqual({
      items: [{ name: 'slime', title: 'Slime', author: 'Ana', description: 'A slime that hops.', license: 'CC0-1.0', files: ['game.json', 'sounds/hop.json', 'sprites/slime.json', 'sprites/slime.png'] }],
      games: [],
      errors: [],
    })
  })

  it('lists the newest first, by when git first had each, and what git has not yet before all', async () => {
    const dir = store({ 'old/item.json': ABOUT, 'old/sounds/a.json': '{}' })
    const git = (args, date) => execFileSync('git', args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
    git(['init', '-q'])
    git(['add', '-A'])
    git(['commit', '-qm', 'old'], '2026-01-01T00:00:00Z')
    for (const name of ['new', 'mid']) {
      fs.mkdirSync(path.join(dir, 'items', name, 'sounds'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'items', name, 'item.json'), ABOUT)
      fs.writeFileSync(path.join(dir, 'items', name, 'sounds', 'a.json'), '{}')
    }
    git(['add', 'items/mid'])
    git(['commit', '-qm', 'mid'], '2026-02-01T00:00:00Z')
    git(['add', 'items/new'])
    git(['commit', '-qm', 'new'], '2026-03-01T00:00:00Z')
    // Changed later, it stays as old as it came.
    fs.writeFileSync(path.join(dir, 'items', 'old', 'sounds', 'b.json'), '{}')
    git(['add', '-A'])
    git(['commit', '-qm', 'changed'], '2026-04-01T00:00:00Z')
    fs.mkdirSync(path.join(dir, 'items', 'just', 'sounds'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'items', 'just', 'item.json'), ABOUT)
    fs.writeFileSync(path.join(dir, 'items', 'just', 'sounds', 'a.json'), '{}')
    expect((await readStore(dir)).items.map((i) => i.name)).toEqual(['just', 'new', 'mid', 'old'])
    // Renamed, it came when it took that name, and one that comes later is newer.
    fs.renameSync(path.join(dir, 'items', 'mid'), path.join(dir, 'items', 'renamed'))
    git(['add', '--', 'items/mid', 'items/renamed'])
    git(['commit', '-qm', 'renamed'], '2026-05-01T00:00:00Z')
    git(['add', '-A'])
    git(['commit', '-qm', 'just'], '2026-06-01T00:00:00Z')
    expect((await readStore(dir)).items.map((i) => i.name)).toEqual(['just', 'renamed', 'new', 'old'])
  })

  it('says what is wrong with an item, and leaves it out', async () => {
    const sound = { 'sounds/hop.json': '{}' }
    expect(await wrong(sound)).toBe('it: no item.json.')
    expect(await wrong({ 'item.json': '{ "title": "A" }', ...sound })).toContain('needs its "author"')
    expect(await wrong({ 'item.json': JSON.stringify({ title: 'A', author: 'B', license: 'CC0-1.0' }), ...sound })).toContain('needs its "description", a line of text (120 characters at most)')
    expect(await wrong({ 'item.json': JSON.stringify({ title: 'A', author: 'B', description: 'x'.repeat(121), license: 'CC0-1.0' }), ...sound })).toContain('needs its "description"')
    expect(await wrong({ 'item.json': JSON.stringify({ title: 'A\nB', author: 'C', description: 'D', license: 'CC0-1.0' }), ...sound })).toContain('a line of text')
    expect(await wrong({ 'item.json': JSON.stringify({ title: 'A', author: 'B', description: 'C', license: 'GPL' }), ...sound })).toContain('CC0-1.0 or CC-BY-4.0')
    expect(await wrong({ 'item.json': ABOUT })).toContain('nothing in it')
    expect(await wrong({ 'item.json': ABOUT, ...sound, 'render.ts': '' })).toContain('render.ts is no file of an item')
    expect(await wrong({ 'item.json': ABOUT, 'sounds/hop.json': '{' })).toContain('could not be read')
    expect(await wrong({ 'item.json': ABOUT, 'sounds/My Hop.json': '{}' })).toContain('is no file of an item')
    expect(await wrong({ 'item.json': ABOUT, 'sprites/slime.json': SPRITE })).toContain('comes without sprites/slime.png')
    expect(await wrong({ 'item.json': ABOUT, 'sprites/slime.json': SPRITE, 'sprites/slime.png': 'a picture, says its name' })).toContain('is no PNG')
    expect(await wrong({ 'item.json': ABOUT, 'sprites/slime.json': SPRITE, 'sprites/slime.png': png(8, 8) })).toContain('is 8 × 8, its frames make 16 × 8')
  })

  it('refuses art larger than the editor opens', async () => {
    const sky = JSON.stringify({ frameWidth: 960, frameHeight: 176, frames: [{}] })
    expect(await wrong({ 'item.json': ABOUT, 'sprites/sky.json': sky, 'sprites/sky.png': png(960, 176) })).toBe(
      `it: sprites/sky.png has frames of 960 × 176: the editor opens none larger than ${MAX_ART_SIZE} × ${MAX_ART_SIZE}.`,
    )
    expect(await wrong({ 'item.json': ABOUT, 'tiles/rock.png': png(64, MAX_ART_SIZE + 1) })).toContain(`tiles/rock.png is 64 × ${MAX_ART_SIZE + 1}`)
    expect(await wrong({ 'item.json': ABOUT, 'fonts/big.png': png(MAX_ART_SIZE + 1, 8) })).toContain('fonts/big.png is')

    // As large as the editor opens: a sprite's frames side by side, an autotile's square frames.
    const largest = { 'item.json': ABOUT, 'sprites/sky.json': JSON.stringify({ frameWidth: MAX_ART_SIZE, frameHeight: MAX_ART_SIZE, frames: [{}, {}] }), 'sprites/sky.png': png(2 * MAX_ART_SIZE, MAX_ART_SIZE), 'tiles/grass.json': '{ "format": "dual" }', 'tiles/grass.png': png(4 * 64, 64), 'fonts/big.png': png(MAX_ART_SIZE, MAX_ART_SIZE) }
    expect(await readStore(store(Object.fromEntries(Object.entries(largest).map(([f, d]) => [`it/${f}`, d]))))).toMatchObject({ errors: [] })
  })

  it('may come with a picture of it, of one size, which is not one of its files', async () => {
    const sounds = { 'it/item.json': ABOUT, 'it/sounds/hop.json': '{}' }
    const { items } = await readStore(store({ ...sounds, 'it/thumbnail.png': png(64, 64) }))
    fs.rmSync(root, { recursive: true, force: true })
    expect(items[0]).toMatchObject({ files: ['sounds/hop.json'], thumbnail: true })

    const files = { 'item.json': ABOUT, 'sounds/hop.json': '{}' }
    expect(await wrong({ ...files, 'thumbnail.png': png(64, 32) })).toContain('thumbnail.png is 64 × 32: it must be 64 × 64')
    expect(await wrong({ ...files, 'thumbnail.png': png(32, 64) })).toContain('thumbnail.png is 32 × 64: it must be 64 × 64')
    expect(await wrong({ ...files, 'thumbnail.png': 'a picture, says its name' })).toContain('thumbnail.png is no PNG')
    expect(await wrong({ ...files, 'thumbnail.png': Buffer.concat([png(64, 64), Buffer.alloc(MAX_THUMBNAIL_BYTES)]) })).toContain('33 KB: 32 at most')
    expect(await wrong({ 'item.json': ABOUT, 'thumbnail.png': png(64, 64) })).toContain('there is nothing in it')
    expect(await wrong({ ...files, 'other.png': png(64, 64) })).toContain('other.png is no file of an item')
  })

  it('takes anything a game folder holds that comes with what it needs', async () => {
    const draw = 'vec4 draw(vec2 at) { return picture(at); }'
    const code = { 'actors/slime.ts': "import { Actor } from 'lucarne'\nimport { hop } from '../code/ai/hop'", 'code/ai/hop.ts': "import '../util.ts'\nimport story from '../writing/story.txt'", 'code/util.ts': '', 'code/writing/story.txt': 'She returned from the lake.' }
    const map = { 'maps/cave.json': '{ "tilesets": ["rock"], "actors": [{ "actor": "slime" }], "sprites": [] }', 'tiles/rock.png': png(128, 16) }
    const all = { ...code, ...map, 'shaders/goo.glsl': draw, 'fonts/tiny.png': png(8, 8), 'songs/walk.json': '{}', 'instruments/bird.wav': '', 'instruments/bird.json': '{}', 'services/score.ts': '' }
    const dir = store(Object.fromEntries(Object.entries({ 'item.json': ABOUT, ...all }).map(([f, d]) => [`it/${f}`, d])))
    expect(await readStore(dir)).toMatchObject({ items: [{ files: Object.keys(all).sort() }], errors: [] })
    fs.rmSync(root, { recursive: true, force: true })

    const says = (files) => wrong({ 'item.json': ABOUT, ...files })
    expect(await says({ ...map })).toContain('maps/cave.json uses actors/slime.ts, which is not in the item')
    expect(await says({ ...code, 'maps/cave.json': map['maps/cave.json'] })).toContain('uses tiles/rock.png')
    expect(await says({ 'actors/slime.ts': code['actors/slime.ts'] })).toContain('actors/slime.ts imports code/ai/hop.ts, which is not in the item')
    expect(await says({ 'code/ai/hop.ts': code['code/ai/hop.ts'], 'code/util.ts': '' })).toContain('code/ai/hop.ts imports code/writing/story.txt, which is not in the item')
    expect(await says({ 'code/a.ts': "import fs from 'node:fs'" })).toContain('code/a.ts imports node:fs')
    expect(await says({ 'services/game.ts': '' })).toContain("services/game.ts is each game's own")
    expect(await says({ 'shaders/sprite.glsl': draw })).toContain("would replace the engine's own")
    expect(await says({ 'shaders/goo.glsl': 'void main() {}' })).toContain('shaders/goo.glsl:1: ')
    expect(await says({ 'instruments/flute.json': '{}' })).toContain('comes without instruments/flute.wav')
    expect(await says({ 'tiles/rock.json': '{}' })).toContain('comes without tiles/rock.png')
    expect(await says({ 'fonts/tiny.json': '{}' })).toContain('comes without fonts/tiny.png')
  })

  it('is refused when it has no items folder', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-store-'))
    await expect(readStore(root)).rejects.toThrow('it is no store')
  })

  it('serves its index and the files it lists, and nothing else', async () => {
    const thumbnail = png(64, 64)
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{"a":1}', 'slime/thumbnail.png': thumbnail })
    fs.writeFileSync(path.join(dir, 'secret'), 'secret')
    let handler
    lucarneStore(dir).configureServer({ middlewares: { use: (_, fn) => (handler = fn) }, config: { logger: { error() {} } } })
    const get = async (url) => {
      const headers = new Map()
      const res = { statusCode: 200, setHeader(name, value) { headers.set(name, value) }, end(body) { this.body = body } }
      await handler({ url }, res)
      return [res.statusCode, res.body, headers.get('Content-Type')]
    }
    expect(JSON.parse((await get('/index.json'))[1]).items[0]).toMatchObject({ name: 'slime', thumbnail: true, files: ['sounds/hop.json'] })
    expect(await get('/items/slime/sounds/hop.json')).toEqual([200, Buffer.from('{"a":1}'), 'application/octet-stream'])
    expect(await get('/items/slime/thumbnail.png')).toEqual([200, thumbnail, 'image/png'])
    for (const url of ['/secret', '/items/slime/item.json', '/items/slime/../../secret', '/items/slime/..%2f..%2fsecret']) expect((await get(url))[0]).toBe(404)
  })
})

const RALLY = { title: 'Rally', author: 'Ana', description: 'A race around a lake.', url: 'https://ana.itch.io/rally' }

describe("a store's games", () => {
  it('are each a picture and where it is played', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' }, { 'rally.json': JSON.stringify(RALLY), 'rally.png': png(160, 100) })
    expect(await readStore(dir)).toMatchObject({ games: [{ name: 'rally', ...RALLY }], errors: [] })
  })

  it('are played on a site for games, over https', () => {
    for (const url of ['https://ana.itch.io/rally', 'https://itch.io/x', 'https://www.newgrounds.com/portal/view/1', 'https://gamejolt.com/games/rally/1', 'https://store.steampowered.com/app/1', 'https://ana.github.io/rally/']) expect(gameSite(url), url).not.toBeNull()
    expect(gameSite('https://ana.itch.io/rally')).toBe('itch.io')
    for (const url of ['http://ana.itch.io/rally', 'https://itch.io.example.com/', 'https://notitch.io/', 'https://ana@itch.io/', 'https://itch.io:8080/', 'javascript:alert(1)', 'https://example.com/', 'itch.io/rally', '']) expect(gameSite(url), url).toBeNull()
  })

  it('say what is wrong with one, and leave it out', async () => {
    const wrongGame = async (about, picture = png(160, 100), more = {}) => {
      const { games, errors } = await readStore(store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' }, { 'rally.json': JSON.stringify(about), ...(picture ? { 'rally.png': picture } : {}), ...more }))
      fs.rmSync(root, { recursive: true, force: true })
      expect(games).toEqual([])
      return errors.join('\n')
    }
    expect(await wrongGame({ ...RALLY, url: 'https://example.com/rally' })).toContain('games/rally: rally.json needs its "url"')
    expect(await wrongGame({ ...RALLY, title: '' })).toContain('needs its "title"')
    expect(await wrongGame(RALLY, null)).toContain('comes without rally.png')
    expect(await wrongGame(RALLY, Buffer.from('not a png, not a png'))).toContain('rally.png is no PNG')
    expect(await wrongGame(RALLY, png(MAX_PICTURE_SIZE + 1, 100))).toContain('at most')
    expect(await wrongGame(RALLY, Buffer.concat([png(160, 100), Buffer.alloc(MAX_PICTURE_BYTES)]))).toContain('at most')
  })

  it('say what else is in games/, beside the games', async () => {
    const { games, errors } = await readStore(store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' }, { 'rally.json': JSON.stringify(RALLY), 'rally.png': png(160, 100), 'notes.txt': '', 'old/rally.png': png(8, 8) }))
    expect(games.map((g) => g.name)).toEqual(['rally'])
    expect(errors).toEqual(['games/notes.txt is no file of a game: a game is <name>.json and <name>.png.', 'games/old is no file of a game: a game is <name>.json and <name>.png.'])
  })

  it('are in the index, newest first, and only their pictures are served', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' }, {
      'rally.json': JSON.stringify(RALLY), 'rally.png': png(160, 100),
      'bad.json': JSON.stringify({ ...RALLY, url: 'https://example.com/' }), 'bad.png': png(8, 8),
    })
    let handler
    lucarneStore(dir).configureServer({ middlewares: { use: (_, fn) => (handler = fn) }, config: { logger: { error() {} } } })
    const get = async (url) => {
      const res = { statusCode: 200, setHeader() {}, end(body) { this.body = body } }
      await handler({ url }, res)
      return [res.statusCode, res.body]
    }
    expect(JSON.parse(String((await get('/index.json'))[1])).games.map((g) => g.name)).toEqual(['rally'])
    const [status, body] = await get('/games/rally.png')
    expect([status, Buffer.from(body).equals(png(160, 100))]).toEqual([200, true])
    for (const url of ['/games/bad.png', '/games/rally.json', '/games/none.png', '/games/../items/slime/item.json']) expect((await get(url))[0], url).toBe(404)
  })

  it('are built into the index, with their pictures, and stop the store while one is wrong', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' }, { 'rally.json': JSON.stringify(RALLY), 'rally.png': png(160, 100) })
    await buildStore(dir)
    const out = path.join(dir, BUILD_DIR)
    expect(fs.readdirSync(path.join(out, 'games'))).toEqual(['rally.png'])
    expect(JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')).games).toEqual([{ name: 'rally', ...RALLY }])
    fs.writeFileSync(path.join(dir, 'games', 'rally.json'), JSON.stringify({ ...RALLY, url: 'https://example.com/' }))
    expect(await buildStore(dir).catch((err) => err.message)).toContain('games/rally: rally.json needs its "url"')
  })
})

describe('a submission', () => {
  const bytes = (text) => new TextEncoder().encode(text)
  const item = (more = {}) => new Map(Object.entries({ 'item.json': ABOUT, 'sounds/hop.json': '{}', ...more }).map(([f, d]) => [f, typeof d === 'string' ? bytes(d) : d]))

  it('travels as text, byte for byte', () => {
    const files = new Map([['a', Uint8Array.from({ length: 256 }, (_, i) => i)], ['b', new Uint8Array()]])
    expect(unpackItem(packItem(files))).toEqual(files)
    for (const text of ['', 'null', '{}', '{"files":{"a":"é"}}']) expect(() => unpackItem(text)).toThrow('could not be read')
  })

  it('is in the store at once, under a free name', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' })
    expect(await takeSubmission(dir, item())).toBe('slime2')
    expect(await takeSubmission(dir, item())).toBe('slime3')
    expect((await readStore(dir)).items.map((i) => i.name)).toEqual(['slime', 'slime2', 'slime3'])
  })

  it('reserves scripts and imported text for packs added by maintainers', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' })
    for (const files of [{ 'actors/slime.ts': '' }, { 'code/story.txt': 'A story' }]) {
      await expect(takeSubmission(dir, item(files))).rejects.toThrow('from its maintainers only')
    }
    expect(fs.readdirSync(path.join(dir, 'items'))).toEqual(['slime'])
  })

  it('that is no item writes nothing', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' })
    for (const bad of [{ '../../out.json': '{}' }, { 'sounds/../../out.json': '{}' }, { 'sounds\\\\out.json': '{}' }, { 'render.ts': '' }, { 'code/../../out.ts': '' }, { 'sounds/hop.json': '{' }, { 'sounds/hop.license.txt': '' }, { 'sounds/big.json': new Uint8Array(MAX_BYTES) }]) {
      await expect(takeSubmission(dir, item(bad)), Object.keys(bad)[0]).rejects.toThrow()
    }
    expect(fs.readdirSync(path.join(dir, 'items'))).toEqual(['slime'])
  })

  it('is taken as JSON only, which another site cannot send, and not too large', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{}' })
    let handler
    lucarneStore(dir).configureServer({ middlewares: { use: (_, fn) => (handler = fn) }, config: { logger: { error() {}, info() {} } } })
    const post = async (body, type = 'application/json', method = 'POST') => {
      const res = { statusCode: 200, setHeader() {}, end(text) { this.body = String(text) } }
      await handler(Object.assign(Readable.from([Buffer.from(body)]), { url: '/submit', method, headers: { 'content-type': type } }), res)
      return [res.statusCode, res.body]
    }
    expect(await post(packItem(item()), 'text/plain')).toEqual([405, 'A submission is a POST of JSON.'])
    expect((await post('', 'application/json', 'GET'))[0]).toBe(405)
    expect(await post('x'.repeat(MAX_PACKED + 1))).toEqual([400, 'it is too large.'])
    expect((await post(packItem(new Map())))[1]).toBe('no item.json.')
    expect(fs.readdirSync(path.join(dir, 'items'))).toEqual(['slime'])
    expect(await post(packItem(item()))).toEqual([200, '{"name":"slime2"}'])
  })
})

describe('a store built', () => {
  it('is its index and the files it lists, read from any site', async () => {
    const thumbnail = png(64, 64)
    const dir = store({
      'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{"a":1}', 'slime/palette.json': '{}', 'slime/thumbnail.png': thumbnail,
      'gem/item.json': ABOUT, 'gem/sounds/gem.json': '{}',
    })
    fs.mkdirSync(path.join(dir, BUILD_DIR, 'old'), { recursive: true })
    await buildStore(dir)
    const out = path.join(dir, BUILD_DIR)
    const written = fs.readdirSync(out, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => fs.statSync(path.join(out, f)).isFile()).sort()
    expect(written).toEqual(['_headers', 'index.json', 'items/gem/sounds/gem.json', 'items/slime/sounds/hop.json', 'items/slime/thumbnail.png'])
    const { items } = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'))
    expect(items.map((i) => i.name)).toEqual(['gem', 'slime'])
    expect(items[0]).not.toHaveProperty('thumbnail')
    expect(items[1]).toMatchObject({ thumbnail: true, files: ['sounds/hop.json'] })
    expect(fs.readFileSync(path.join(out, 'items/slime/thumbnail.png'))).toEqual(thumbnail)
    expect(fs.readFileSync(path.join(out, '_headers'), 'utf8')).toContain('Access-Control-Allow-Origin: *')
  })

  it('comes with the program that takes submissions, and every file of the engine it imports', async () => {
    const dir = store({ 'gem/item.json': ABOUT, 'gem/sounds/gem.json': '{}' })
    fs.mkdirSync(path.join(dir, WORKER_DIR, 'old'), { recursive: true })
    await buildStore(dir)
    const worker = path.join(dir, WORKER_DIR)
    const files = fs.readdirSync(worker).sort()
    expect(files).toEqual(['layout.mjs', 'names.mjs', 'shaders.mjs', 'storeformat.mjs', 'storenews.mjs', 'storesubmit.mjs', 'storeworker.mjs'])
    for (const file of files) {
      for (const [, next] of fs.readFileSync(path.join(worker, file), 'utf8').matchAll(/from '\.\/([^']+)'/g)) expect(files, `${file} imports ${next}`).toContain(next)
    }
    const { default: program } = await import(pathToFileURL(path.join(worker, 'storeworker.mjs')).href)
    expect(typeof program.fetch).toBe('function')
  })

  it('is not written while any item is wrong', async () => {
    const dir = store({ 'slime/item.json': ABOUT, 'slime/sounds/hop.json': '{', 'gem/item.json': ABOUT, 'gem/sounds/gem.json': '{}' })
    const error = await buildStore(dir).catch((err) => err.message)
    expect(error).toContain('slime: sounds/hop.json could not be read')
    expect(fs.existsSync(path.join(dir, BUILD_DIR))).toBe(false)
  })

  it('builds items with scripts, which only its maintainers put in its repo', async () => {
    const dir = store({ 'bob/item.json': ABOUT, 'bob/actors/bob.ts': '', 'bob/code/walk.ts': '' })
    const items = await buildStore(dir)
    expect(items.map((i) => i.name)).toEqual(['bob'])
    expect(fs.existsSync(path.join(dir, BUILD_DIR, 'items', 'bob', 'code', 'walk.ts'))).toBe(true)
  })

  it('is read from its address, and submits there', () => {
    const plugin = lucarneStore('http://localhost:8787/')
    expect(plugin.configureServer).toBeUndefined()
    expect(plugin.transformIndexHtml()).toEqual([{ tag: 'meta', attrs: { name: 'lucarne-store', content: 'http://localhost:8787' }, injectTo: 'head' }])
  })
})

it("the sample store's items are all right", async () => {
  const { items, errors } = await readStore(path.join(import.meta.dirname, 'example-store'))
  expect(errors).toEqual([])
  expect(items.map((i) => i.name).sort()).toEqual(['gem', 'meadow', 'menu-sounds', 'shine', 'slime', 'sparkles', 'stroll', 'treasure'])
})

it("the sample store's games are all right", async () => {
  const { games, errors } = await readStore(path.join(import.meta.dirname, 'example-store'))
  expect(errors).toEqual([])
  expect(games.map((g) => g.name)).toEqual(['meadow-walk'])
})
