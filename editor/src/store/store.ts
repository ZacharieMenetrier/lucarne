// The store's logic, without the DOM (decisions/store.md): reading an item, fitting it to the
// game it is added to (its colors, its names, its tags and layers, its maps' place in the
// world), and making one of the game's own files. The page (storepage.ts) shows the items and
// adds them; the dialog (submit.ts) sends one.

import { replaceColors } from '../bitmap'
import { colorToHex, hexToColor, type Color } from '../color'
import { parseMap, reframe, renameSprite, renameTileset, serializeMap, type GameMap } from '../map'
import { boardBase } from '../project'
import { MAX_ART_SIZE, boxTags, isFont, isTileset, parseMeta, parseTilesetTiles, type Sprite } from '../sprite'
import { parseSettings, serializeSettings, type GameSettings } from '../../../runtime/game'
import { MAX_LAYERS, type LayerSettings } from '../../../runtime/layers'
import { oklab } from '../../../runtime/palette'
import { parseSong, serializeSong, type Song } from '../../../runtime/sound/sound'
import { parseSound, type Sound } from '../../../runtime/sound/sfx'
import { TAG_SLOTS, normalCollide, type TagSettings } from '../../../runtime/tags'
import { ACTORS_DIR, CODE_DIR, FONTS_DIR, INSTRUMENTS_DIR, MAPS_DIR, SERVICES_DIR, SETTINGS_FILE, SHADERS_DIR, SONGS_DIR, SOUNDS_DIR, SPRITES_DIR, TILES_DIR } from '../../../server/layout.mjs'
import { NAME_RE } from '../../../server/names.mjs'
import { CODE_FOLDERS, ITEMS_DIR, ITEM_FILE, LICENSES, fileError, gameSite, hasCode, importsOf, type License, type StoreGame, type StoreItem } from '../../../server/storeformat.mjs'
import type { NewsPost } from '../../../server/storenews.mjs'

export type { StoreItem, StoreGame }
export type { NewsPost }

const decoder = new TextDecoder()
const encoder = new TextEncoder()

/** The folder of a file, its path without its ending (what its thing is called here: `sprites/slime`), and that ending. */
function partsOf(path: string) {
  const [, base, ext] = /^([^.]*)\.(.+)$/.exec(path)!
  return { dir: base.slice(0, base.indexOf('/')), base, name: base.slice(base.indexOf('/') + 1), ext }
}

/** An item read: its files, and what they hold. */
export interface ItemContents {
  item: StoreItem
  files: Map<string, Uint8Array>
  /** Its sprites, tilesets and fonts as drawn, by their names on the board. */
  art: Sprite[]
  maps: GameMap[]
  songs: Map<string, Song>
  sounds: Map<string, Sound>
  /** Its game.json: the tags and the layers it uses, its tile size. */
  settings: GameSettings
}

/** The items of a store's index.json, in its order (newest first). One this editor does not know
 * how to add is left out; one from a store built before items had a description has none. */
export function parseIndex(text: string): StoreItem[] {
  const raw = JSON.parse(text) as { items?: unknown }
  if (!Array.isArray(raw?.items)) throw new Error('its index has no list of items')
  return (raw.items as Partial<StoreItem>[]).filter((i): i is StoreItem =>
    typeof i?.name === 'string' && NAME_RE.test(i.name) &&
    typeof i.title === 'string' && typeof i.author === 'string' &&
    typeof i.license === 'string' && Object.hasOwn(LICENSES, i.license) &&
    Array.isArray(i.files) && i.files.every((f) => typeof f === 'string' && fileError(f) === null),
  ).map(({ thumbnail, ...i }) => ({ ...i, description: typeof i.description === 'string' ? i.description : '', ...(thumbnail === true ? { thumbnail } : {}) }))
}

/** The games of a store's index.json, in its order (newest first): none from a store built
 * before it had games. One whose address is on no site games are played on is left out. */
export function parseGames(text: string): StoreGame[] {
  const raw = JSON.parse(text) as { games?: unknown }
  if (!Array.isArray(raw?.games)) return []
  return (raw.games as Partial<StoreGame>[]).filter((g): g is StoreGame =>
    typeof g?.name === 'string' && NAME_RE.test(g.name) &&
    typeof g.title === 'string' && typeof g.author === 'string' && typeof g.description === 'string' &&
    typeof g.url === 'string' && gameSite(g.url) !== null,
  )
}

/** Lucarne's releases, newest first, as the store gives them (`NEWS_PATH`). */
export function parseNews(text: string): NewsPost[] {
  const raw = JSON.parse(text) as { news?: unknown }
  if (!Array.isArray(raw?.news)) throw new Error('they are no list of releases')
  return (raw.news as Partial<NewsPost>[]).filter((n): n is NewsPost =>
    typeof n?.name === 'string' && typeof n.title === 'string' && typeof n.date === 'number' &&
    typeof n.url === 'string' && /^https:\/\//.test(n.url) &&
    Array.isArray(n.changes) && n.changes.every((c) => typeof c === 'string'),
  )
}

/** The authors of the store, those with the most items first, then by name. */
export function topAuthors(items: readonly StoreItem[]): { author: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const { author } of items) counts.set(author, (counts.get(author) ?? 0) + 1)
  return [...counts].map(([author, count]) => ({ author, count }))
    .sort((a, b) => b.count - a.count || a.author.localeCompare(b.author, undefined, { sensitivity: 'base' }))
}

/** The files of an item in these folders. */
export function filesIn(item: StoreItem, folders: readonly string[]): string[] {
  return item.files.filter((f) => folders.some((d) => f.startsWith(`${d}/`)))
}

/**
 * Reads an item: `read` gives a file of the store, `makeSprite` makes a sprite, a tileset or a
 * font of its files, as the project does for the game's own. Throws when the item cannot be
 * added to a game of that tile size: tiles fit no other.
 */
export async function readItem(
  item: StoreItem,
  tileSize: number,
  read: (path: string) => Promise<Uint8Array>,
  makeSprite: (name: string, files: { png: Uint8Array; json: string | null }) => Promise<Sprite>,
): Promise<ItemContents> {
  const files = new Map(await Promise.all(item.files.map(async (f) => [f, await read(`${ITEMS_DIR}/${item.name}/${f}`)] as const)))
  const text = (path: string) => (files.has(path) ? decoder.decode(files.get(path)) : null)
  const settings = parseSettings(text(SETTINGS_FILE))
  if (settings.tileSize !== tileSize && filesIn(item, [TILES_DIR, MAPS_DIR]).length) throw new Error(`its tiles are ${settings.tileSize} pixels wide, and this game's are ${tileSize}`)
  const each = (dir: string, ext: string) => filesIn(item, [dir]).map(partsOf).filter((p) => p.ext === ext)
  const art = await Promise.all([SPRITES_DIR, TILES_DIR, FONTS_DIR].flatMap((dir) => each(dir, 'png')).map(async ({ dir, base, name }) => {
    const sprite = await makeSprite(dir === SPRITES_DIR ? name : base, { png: files.get(`${base}.png`)!, json: text(`${base}.json`) })
    if (sprite.frames.some((f) => f.width > MAX_ART_SIZE || f.height > MAX_ART_SIZE)) throw new Error(`${name} is larger than ${MAX_ART_SIZE} pixels`)
    return sprite
  }))
  return {
    item,
    files,
    art,
    maps: each(MAPS_DIR, 'json').map(({ base, name }) => parseMap(name, text(`${base}.json`)!)),
    songs: new Map(each(SONGS_DIR, 'json').map(({ base, name }) => [name, parseSong(text(`${base}.json`)!)])),
    sounds: new Map(each(SOUNDS_DIR, 'json').map(({ base, name }) => [name, parseSound(text(`${base}.json`)!)])),
    settings,
  }
}

/** How the cards can be ordered, each way: by when they came (the store lists the newest first),
 * or by title. One list of four, not an order and a direction: one control. */
export const SORTS = { newest: 'Newest', oldest: 'Oldest', az: 'Name A–Z', za: 'Name Z–A' } as const
export type Sort = keyof typeof SORTS

/** The items, or the games, in that order; `items` is the store's (newest first, as its games are). */
export function sortItems<T extends { item: { title: string } }>(items: readonly T[], by: Sort): T[] {
  if (by === 'newest') return [...items]
  if (by === 'oldest') return [...items].reverse()
  const named = [...items].sort((a, b) => a.item.title.localeCompare(b.item.title, undefined, { sensitivity: 'base', numeric: true }))
  return by === 'az' ? named : named.reverse()
}

/** Is this item one that `words` look for: every one of them in its title, its author, its
 * description or its files' names? With `folders` (a kind's), it must hold something in one of
 * them too. */
export function isFound(item: StoreItem, words: string, folders: readonly string[] = []): boolean {
  if (folders.length && !filesIn(item, folders).length) return false
  const text = [item.title, item.author, item.description, item.name, ...item.files].join(' ').toLowerCase()
  return words.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}

/** Is this game one that `words` look for: every one of them in its title, its author, its
 * description or the site it is on? */
export function isGameFound(game: StoreGame, words: string): boolean {
  const text = [game.title, game.author, game.description, game.name, gameSite(game.url) ?? ''].join(' ').toLowerCase()
  return words.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}

// --- Adding -----------------------------------------------------------------------

/** What an item is fitted to. */
export interface FitGame {
  settings: GameSettings
  palette: readonly string[]
  maps: readonly { x: number; y: number; width: number; height: number }[]
  /** Does the game have something of that name already (`sprites/slime`)? */
  taken: (base: string) => boolean
}

/** An item as a game gets it. */
export interface FittedItem {
  art: Sprite[]
  /** Every other file, by its path in the game. */
  files: Map<string, Uint8Array>
  /** The game's settings with the tags and layers it brings; null when it brings none. */
  settings: GameSettings | null
  /** What was added, by name, without its folder. */
  names: string[]
  /** What was added, by its path without its ending (`sprites/slime2`), as `boardBase` says it. */
  bases: string[]
}

/**
 * An item without its scripts: what the editor online adds, as it syncs no code with GitHub and
 * builds none. Its art, maps, songs and sounds still come, and fit the game as any item's do.
 */
export function withoutCode(contents: ItemContents): ItemContents {
  const isCode = (f: string) => CODE_FOLDERS.some((d) => f.startsWith(`${d}/`))
  return {
    ...contents,
    item: { ...contents.item, files: contents.item.files.filter((f) => !isCode(f)) },
    files: new Map([...contents.files].filter(([f]) => !isCode(f))),
  }
}

/** Whether an item is only scripts (and the game.json they name tags from): nothing of it comes online. */
export function isOnlyCode(files: readonly string[]): boolean {
  return files.every((f) => f === SETTINGS_FILE || CODE_FOLDERS.some((d) => f.startsWith(`${d}/`)))
}

/** Fits an item to a game; throws what stops it, before anything is written. */
export function fitItem({ item, files, art, maps, songs, settings }: ItemContents, game: FitGame): FittedItem {
  const code = hasCode(item.files)
  const names = namesFor(item, code, game.taken)
  const renamed = (dir: string, name: string) => names.get(`${dir}/${name}`)?.slice(dir.length + 1) ?? name

  const colors = matchColors(art, game.palette)
  const tags = fitTags(usedTags(art, code ? settings.tags : []), settings, game.settings)
  const layers = fitLayers(code ? settings.layers : usedLayers(art), settings, game.settings)
  const fittedArt = recolored(art, colors).map((s) => {
    const base = names.get(boardBase(s.name))!
    return fitSprite(s, isTileset(s.name) || isFont(s.name) ? base : renamed(SPRITES_DIR, s.name), tags.slots, settings.defaultLayer)
  })

  const out = new Map<string, Uint8Array>()
  const license = (base: string, changed: boolean) => out.set(`${base}.license.txt`, encoder.encode(licenseText(item, changed)))
  for (const s of fittedArt) license(boardBase(s.name), !isFont(s.name) && colors.size > 0)
  for (const [path, data] of files) {
    if (path === SETTINGS_FILE) continue
    const { dir, base, ext, name } = partsOf(path)
    if (([SPRITES_DIR, TILES_DIR, FONTS_DIR, MAPS_DIR] as string[]).includes(dir)) continue
    const to = names.get(base)!
    if (CODE_FOLDERS.includes(dir) || dir === SHADERS_DIR) {
      // Code has no file next to it: who made it is said at its top.
      const top = licenseText(item, false).trimEnd().split('\n').map((l) => `// ${l}\n`).join('')
      out.set(`${to}.${ext}`, encoder.encode(`${top}\n${decoder.decode(data)}`))
      continue
    }
    license(to, false)
    if (dir !== SONGS_DIR) out.set(`${to}.${ext}`, data)
    else {
      const song = songs.get(name)!
      out.set(`${to}.json`, encoder.encode(serializeSong({ ...song, instruments: song.instruments.map((p) => ({ ...p, instrument: renamed(INSTRUMENTS_DIR, p.instrument) })) })))
    }
  }
  // Last: a map shows what the others hold.
  for (const map of placeMaps(maps, game)) {
    for (const t of new Set(map.tilesets)) renameTileset(map, t, renamed(TILES_DIR, t))
    for (const s of new Set(map.sprites.map((p) => p.sprite))) renameSprite(map, s, renamed(SPRITES_DIR, s))
    const base = names.get(`${MAPS_DIR}/${map.name}`)!
    license(base, false)
    out.set(`${base}.json`, encoder.encode(serializeMap(map)))
  }

  const now: GameSettings = { ...game.settings, tags: tags.tags, collide: tags.collide, layers }
  return {
    art: fittedArt,
    files: out,
    settings: serializeSettings(now) === serializeSettings(game.settings) ? null : now,
    names: [...new Set([...names.values()].map((b) => b.slice(b.indexOf('/') + 1)))],
    bases: [...new Set(names.values())],
  }
}

/**
 * The name in the game of each thing of an item (`sprites/slime` → `sprites/slime2`). Code
 * names things in its text, so an item with code keeps its names, and cannot be added to a
 * game that has one of them. Only its songs name its instruments: those can always change.
 */
function namesFor(item: StoreItem, code: boolean, taken: (base: string) => boolean): Map<string, string> {
  const bases = [...new Set(item.files.filter((f) => f !== SETTINGS_FILE).map((f) => partsOf(f).base))]
  const fixed = code ? bases.filter((b) => !b.startsWith(`${INSTRUMENTS_DIR}/`)) : []
  const clash = fixed.filter(taken)
  if (clash.length) throw new Error(`the game already has ${clash.join(', ')}, and its code goes by ${clash.length === 1 ? 'that name' : 'those names'}`)
  return new Map([...fixed.map((b) => [b, b] as const), ...freeNames(bases.filter((b) => !fixed.includes(b)), (b) => !taken(b))])
}

/**
 * The names an item's things get in the game: their own, or when one is taken, all with the
 * same number after them (slime2, slime-hop2), so that they still read as a set.
 */
export function freeNames(names: readonly string[], isFree: (name: string) => boolean): Map<string, string> {
  for (let i = 1; ; i++) {
    const named = names.map((n) => [n, i === 1 ? n : `${n}${i}`] as const)
    if (named.every(([, to]) => isFree(to))) return new Map(named)
  }
}

/**
 * The colors of an item that change in a game of this palette, each with the one it becomes:
 * the nearest to it, as the eye sees them (Oklab). See-through colors stay as they are, and so
 * does everything in a game whose palette has no opaque color. A font is drawn in white only.
 */
export function matchColors(art: readonly Sprite[], palette: readonly string[]): Map<Color, Color> {
  const inks = palette.map(hexToColor).filter(isOpaque).map((color) => ({ color, lab: labOf(color) }))
  const out = new Map<Color, Color>()
  if (!inks.length) return out
  const seen = new Set<Color>()
  for (const s of art) if (!isFont(s.name)) for (const f of s.frames) for (const c of f.data) seen.add(c)
  for (const c of seen) {
    if (!isOpaque(c)) continue
    const [l, a, b] = labOf(c)
    let best = inks[0].color
    let least = Infinity
    for (const { color, lab } of inks) {
      const d = (lab[0] - l) ** 2 + (lab[1] - a) ** 2 + (lab[2] - b) ** 2
      if (d < least) {
        least = d
        best = color
      }
    }
    if (best !== c) out.set(c, best)
  }
  return out
}

const isOpaque = (c: Color) => c >>> 24 === 255
const labOf = (c: Color) => oklab(parseInt(colorToHex(c).slice(1), 16))

/** Art in other colors (see `matchColors`): copies, the ones given stay as drawn. */
export function recolored(art: readonly Sprite[], colors: ReadonlyMap<Color, Color>): Sprite[] {
  return art.map((s) => {
    const frames = s.frames.map((f) => f.clone())
    if (!isFont(s.name)) for (const f of frames) replaceColors(f, colors)
    return { ...s, meta: structuredClone(s.meta), frames }
  })
}

/** The tags of the boxes drawn on art (a sprite's are its frames', a tileset's its tiles'), and
 * those `named`, which code may name. */
function usedTags(art: readonly Sprite[], named: readonly string[]): number[] {
  const drawn = art.flatMap((s) => [...boxTags(s.meta), ...(s.meta.boxes ?? []).map((b) => b.tag)])
  return [...new Set([...drawn, ...named.flatMap((n, i) => (n ? [i] : []))])].sort((a, b) => a - b)
}

/** The layers art asks for. */
function usedLayers(art: readonly Sprite[]): string[] {
  return art.flatMap((s) => [...(s.meta.layer ? [s.meta.layer] : []), ...(s.meta.layers ?? []).map((l) => l.layer)])
}

/**
 * Takes the tags `used` of an item into a game's: each by its name, a name the game lacks in
 * its first unused slot, where it collides with what it does in the item. How two tags the game had
 * already collide is the game's, and stays. `slots` gives the game's slot for the item's.
 */
export function fitTags(used: readonly number[], item: TagSettings, game: TagSettings): TagSettings & { slots: Map<number, number> } {
  const tags = [...game.tags]
  const slots = new Map<number, number>()
  const added = new Set<number>()
  for (const tag of used) {
    const name = item.tags[tag]
    if (!name) throw new Error('it has a box whose tag has no name')
    let slot = tags.indexOf(name)
    if (slot < 0) {
      slot = tags.findIndex((n, i) => i > 0 && !n)
      if (slot < 0) slot = tags.length
      if (slot >= TAG_SLOTS) throw new Error(`a game has ${TAG_SLOTS} tags at most, and the item brings “${name}”`)
      tags[slot] = name
      added.add(slot)
    }
    slots.set(tag, slot)
  }
  // A slot left unnamed may keep pairs of a tag it had: they are not the new tag's.
  const kept = game.collide.filter(([a, b]) => !added.has(a) && !added.has(b))
  const brought = item.collide
    .filter(([a, b]) => slots.has(a) && slots.has(b))
    .map(([a, b]) => [slots.get(a)!, slots.get(b)!])
    .filter(([a, b]) => added.has(a) || added.has(b))
  return { tags, collide: normalCollide([...kept, ...brought]), slots }
}

/**
 * The game's layers with the ones `used` of an item it lacks, each put just above the layer
 * it is above in the item (or under the one it is under). The item's default layer is the
 * game's, whatever its name.
 */
export function fitLayers(used: readonly string[], item: LayerSettings, game: LayerSettings): string[] {
  const out = [...game.layers]
  const inGame = (name: string) => out.indexOf(name === item.defaultLayer ? game.defaultLayer : name)
  item.layers.forEach((name, i) => {
    if (!used.includes(name) || inGame(name) >= 0) return
    if (out.length >= MAX_LAYERS) throw new Error(`a game has ${MAX_LAYERS} layers at most, and the item brings “${name}”`)
    const under = item.layers.slice(0, i).map(inGame).filter((k) => k >= 0)
    const over = item.layers.slice(i + 1).map(inGame).filter((k) => k >= 0)
    out.splice(under.length ? under[under.length - 1] + 1 : over.length ? over[0] : out.length, 0, name)
  })
  return out
}

/** A piece of art of an item as the game gets it: its name there, its boxes' tags the game's,
 * and the game's default layer where it was on the item's. */
export function fitSprite(sprite: Sprite, name: string, slots: ReadonlyMap<number, number>, defaultLayer: string): Sprite {
  const meta = structuredClone(sprite.meta)
  const fit = <T extends { tag: number }>(boxes: T[]) => boxes.map((b) => ({ ...b, tag: slots.get(b.tag)! })).sort((a, b) => a.tag - b.tag)
  if (meta.layer === defaultLayer) delete meta.layer
  if (meta.layers) meta.layers = meta.layers.filter((l) => l.layer !== defaultLayer)
  if (meta.boxes) meta.boxes = fit(meta.boxes)
  for (const f of meta.frames) if (f.boxes) f.boxes = fit(f.boxes)
  return { ...sprite, name, meta }
}

/** The cells left between the game's maps and an item's: maps that touch are walked between. */
const MAP_GAP = 2

/**
 * The maps of an item in the game's world: right of every map there, as they are to each
 * other. One smaller than the game's screen gets empty cells, as no map may be.
 */
function placeMaps(maps: readonly GameMap[], { maps: there, settings }: FitGame): GameMap[] {
  if (!maps.length) return []
  const left = Math.min(...maps.map((m) => m.x))
  const top = Math.min(...maps.map((m) => m.y))
  const x = there.length ? Math.max(...there.map((m) => m.x + m.width)) + MAP_GAP : 0
  const y = there.length ? Math.min(...there.map((m) => m.y)) : 0
  const placed = maps.map((m) => {
    // Moved with what it holds, then grown: what it places is told from its top left corner.
    const moved = { ...m, x: m.x - left + x, y: m.y - top + y }
    return reframe(moved, moved.x, moved.y, Math.max(m.width, settings.columns), Math.max(m.height, settings.rows), settings.tileSize)
  })
  const overlap = placed.some((a, i) => placed.slice(i + 1).some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height))
  if (overlap) throw new Error("its maps are smaller than this game's screen, and too close to each other to grow")
  return placed
}

/** Where the license of each thing of an item starts, as `isFromStore` finds it. */
const FROM_STORE = ', from the Lucarne store.'

/** The license that goes with each file of an item (<name>.license.txt, or the top of its
 * code): who made it, and what changed, as CC BY asks. */
export function licenseText(item: StoreItem, changed: boolean): string {
  const { name, url } = LICENSES[item.license]
  return `${storeLine(item)}\nLicense: ${name}, ${url}\n${changed ? "Changed: its colors are the game's.\n" : ''}`
}

/** The first line of the license of everything an item brings: the game knows by it what it has
 * of the store, as nothing else is written. */
export function storeLine(item: Pick<StoreItem, 'title' | 'author'>): string {
  return `"${item.title}" by ${item.author}${FROM_STORE}`
}

/** The `storeLine` a license or a file of code starts with, or null when it came from no store. */
export function cameFrom(text: string): string | null {
  const first = /^(?:\/\/ )?([^\n]*)/.exec(text)![1].trimEnd()
  return first.endsWith(FROM_STORE) ? first : null
}

/** Is this code from the store, by what is at its top? */
export function isFromStore(code: string): boolean {
  return code.startsWith('// ') && cameFrom(code) !== null
}

// --- Submitting -------------------------------------------------------------------

/** What code calls the things of each folder by: `sprite('slime')`. */
const CALLED: readonly (readonly [RegExp, string])[] = [
  [/\bsprite\(\s*(['"`])([a-z0-9_-]+)\1/g, SPRITES_DIR],
  [/\bsound\(\s*(['"`])([a-z0-9_-]+)\1/g, SOUNDS_DIR],
  [/\bsong\(\s*(['"`])([a-z0-9_-]+)\1/g, SONGS_DIR],
  [/\bshader\(\s*(['"`])([a-z0-9_-]+)\1/g, SHADERS_DIR],
  [/\bfont\(\s*(['"`])([a-z0-9_-]+)\1/g, FONTS_DIR],
  [/\b(?:map|addMap)\(\s*(['"`])([a-z0-9_-]+)\1/g, MAPS_DIR],
  [/\btileset:\s*(['"`])([a-z0-9_-]+)\1/g, TILES_DIR],
]

/** The files of a thing of the game (`sprites/slime`), by their endings: the first it must have. */
const ENDINGS: Record<string, readonly string[]> = {
  [SPRITES_DIR]: ['png', 'json'],
  [TILES_DIR]: ['png', 'json'],
  [FONTS_DIR]: ['png'],
  [MAPS_DIR]: ['json'],
  [SONGS_DIR]: ['json'],
  [INSTRUMENTS_DIR]: ['wav', 'json'],
  [SOUNDS_DIR]: ['json'],
  [SHADERS_DIR]: ['glsl'],
  [ACTORS_DIR]: ['ts'],
  [SERVICES_DIR]: ['ts'],
  [CODE_DIR]: ['ts'],
}

const dirOf = (base: string) => base.slice(0, base.indexOf('/'))

/** The file a thing of the game cannot be without. */
export const mainFile = (base: string) => `${base}.${ENDINGS[dirOf(base)][0]}`

/**
 * What is chosen with all it needs to work in another game: a map its tilesets, actors and
 * sprites, a song its instruments, code what it imports and what it names in its calls, and what
 * these need in turn. `has`: the game has that one (the engine's own instruments are in no item).
 */
export async function withNeeds(chosen: Iterable<string>, read: (path: string) => Promise<Uint8Array | null>, has: (base: string) => boolean): Promise<Set<string>> {
  const out = new Set(chosen)
  // A set goes on with what is added to it meanwhile.
  for (const base of out) {
    const dir = dirOf(base)
    const isCode = CODE_FOLDERS.includes(dir)
    if (!isCode && dir !== MAPS_DIR && dir !== SONGS_DIR) continue
    const data = await read(mainFile(base))
    if (!data) continue
    const text = decoder.decode(data)
    const needs: string[] = []
    if (dir === MAPS_DIR) {
      const map = parseMap(base, text)
      needs.push(...map.tilesets.map((t) => `${TILES_DIR}/${t}`), ...map.actors.map((a) => `${ACTORS_DIR}/${a.actor}`), ...map.sprites.map((s) => `${SPRITES_DIR}/${s.sprite}`))
    } else if (dir === SONGS_DIR) needs.push(...parseSong(text).instruments.map((p) => `${INSTRUMENTS_DIR}/${p.instrument}`))
    else {
      needs.push(...importsOf(mainFile(base), text).map((f) => f.replace(/\.ts$/, '')))
      for (const [call, folder] of CALLED) for (const m of text.matchAll(call)) needs.push(`${folder}/${m[2]}`)
    }
    for (const n of needs) if (has(n)) out.add(n)
  }
  return out
}

/**
 * The files of an item made of the game's own: `chosen` (`sprites/<name>`, `actors/<name>`…, see
 * `withNeeds`) as `read` gives them, its item.json, and a game.json with what it uses of the
 * game's: its tile size, the tags and the layers its art has or its code names.
 */
export async function itemFiles(
  about: { title: string; author: string; description: string; license: License },
  chosen: Iterable<string>,
  game: GameSettings,
  read: (path: string) => Promise<Uint8Array | null>,
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>([[ITEM_FILE, encoder.encode(JSON.stringify(about, null, 2) + '\n')]])
  const tags = new Set<number>()
  const layers = new Set<string>()
  let tiles = false
  for (const base of [...chosen].sort()) {
    const dir = dirOf(base)
    for (const ext of [...ENDINGS[dir]].sort()) {
      const data = await read(`${base}.${ext}`)
      if (data) files.set(`${base}.${ext}`, data)
      else if (`${base}.${ext}` === mainFile(base) || dir === SPRITES_DIR) throw new Error(`${base}.${ext} is not in the game folder any more`)
    }
    if (dir === TILES_DIR || dir === MAPS_DIR) tiles = true
    const json = files.get(`${base}.json`)
    if (json && dir === SPRITES_DIR) {
      const meta = parseMeta(decoder.decode(json))
      for (const t of boxTags(meta)) tags.add(t)
      if (meta.layer) layers.add(meta.layer)
    } else if (json && dir === TILES_DIR) {
      const said = parseTilesetTiles(decoder.decode(json), game.tileSize)
      for (const b of said.boxes) tags.add(b.tag)
      for (const l of said.layers) layers.add(l.layer)
    } else if (CODE_FOLDERS.includes(dir)) {
      const text = decoder.decode(files.get(`${base}.ts`))
      const named = (name: string) => name !== '' && ["'", '"', '`'].some((q) => text.includes(q + name + q))
      game.tags.forEach((t, i) => named(t) && tags.add(i))
      for (const l of game.layers) if (named(l)) layers.add(l)
    }
  }
  layers.delete(game.defaultLayer)
  if (tags.size || layers.size || tiles) {
    files.set(SETTINGS_FILE, encoder.encode(serializeSettings({
      ...game,
      // The first slot always has a name; the others only when something has their tag.
      tags: game.tags.map((name, i) => (i === 0 || tags.has(i) ? name : '')),
      collide: game.collide.filter(([a, b]) => tags.has(a) && tags.has(b)),
      layers: game.layers.filter((l) => l === game.defaultLayer || layers.has(l)),
    })))
  }
  return files
}
