// The store's logic, without the DOM (decisions/store.md): reading an item, and fitting it to
// the game it is added to: its colors, its names, the tags of its boxes. The page
// (storepage.ts) shows the items and adds them.

import { replaceColors } from '../bitmap'
import { colorToHex, hexToColor, type Color } from '../color'
import { MAX_SIZE, boxTags, parseMeta, type Sprite } from '../sprite'
import { parseSettings } from '../../../runtime/game'
import { oklab } from '../../../runtime/palette'
import { parseSound, type Sound } from '../../../runtime/sound/sfx'
import { TAG_SLOTS, normalCollide, type TagSettings } from '../../../runtime/tags'
import { SETTINGS_FILE, SOUNDS_DIR, SPRITES_DIR } from '../../../server/layout.mjs'
import { NAME_RE } from '../../../server/names.mjs'
import { ITEMS_DIR, ITEM_FILE, LICENSES, type License, type StoreItem } from '../../../server/storeformat.mjs'

export type { StoreItem }

/** An item's art and sounds, as drawn, by name. */
export interface ItemContents {
  sprites: Sprite[]
  sounds: Map<string, Sound>
  /** The tags its boxes are drawn with. */
  tags: TagSettings
}

/** The items of a store's index.json. One this editor does not know how to add is left out. */
export function parseIndex(text: string): StoreItem[] {
  const raw = JSON.parse(text) as { items?: unknown }
  if (!Array.isArray(raw?.items)) throw new Error('its index has no list of items')
  return (raw.items as Partial<StoreItem>[]).filter((i): i is StoreItem =>
    typeof i?.name === 'string' && NAME_RE.test(i.name) &&
    typeof i.title === 'string' && typeof i.author === 'string' &&
    typeof i.license === 'string' && Object.hasOwn(LICENSES, i.license) &&
    Array.isArray(i.files) && i.files.every((f) => f === SETTINGS_FILE || fileOf(f) !== null))
}

/** A file of an item: its folder, its name and its ending; null for what an item cannot hold. */
function fileOf(path: unknown): { dir: string; name: string; ext: string } | null {
  const [, dir, name, ext] = (typeof path === 'string' && /^([a-z]+)\/([^/.]+)\.(png|json)$/.exec(path)) || []
  if (!NAME_RE.test(name ?? '')) return null
  return dir === SPRITES_DIR || (dir === SOUNDS_DIR && ext === 'json') ? { dir, name, ext } : null
}

/** The names of an item's sprites, or of its sounds. */
export function namesIn(item: StoreItem, dir: string): string[] {
  return [...new Set(item.files.map(fileOf).filter((f) => f?.dir === dir).map((f) => f!.name))]
}

/**
 * Reads an item: `read` gives a file of the store, `makeSprite` makes a sprite of its two
 * files, as the project does for the game's own.
 */
export async function readItem(
  item: StoreItem,
  read: (path: string) => Promise<Uint8Array>,
  makeSprite: (name: string, png: Uint8Array, json: string) => Promise<Sprite>,
): Promise<ItemContents> {
  const file = (path: string) => read(`${ITEMS_DIR}/${item.name}/${path}`)
  const text = async (path: string) => new TextDecoder().decode(await file(path))
  const [sprites, sounds, settings] = await Promise.all([
    Promise.all(namesIn(item, SPRITES_DIR).map(async (name) => {
      const [png, json] = await Promise.all([file(`${SPRITES_DIR}/${name}.png`), text(`${SPRITES_DIR}/${name}.json`)])
      const sprite = await makeSprite(name, png, json)
      if (sprite.meta.frameWidth > MAX_SIZE || sprite.meta.frameHeight > MAX_SIZE) throw new Error(`${name} is larger than ${MAX_SIZE} pixels`)
      return sprite
    })),
    Promise.all(namesIn(item, SOUNDS_DIR).map(async (name) => [name, parseSound(await text(`${SOUNDS_DIR}/${name}.json`))] as const)),
    item.files.includes(SETTINGS_FILE) ? text(SETTINGS_FILE) : null,
  ])
  const { tags, collide } = parseSettings(settings)
  return { sprites, sounds: new Map(sounds), tags: { tags, collide } }
}

/** Is this item one that `words` look for: every one of them in its title, its author or its
 * files' names? With a `folder` (`sounds`), it must hold something of that kind too. */
export function isFound(item: StoreItem, words: string, folder = ''): boolean {
  if (folder && !item.files.some((f) => f.startsWith(`${folder}/`))) return false
  const text = [item.title, item.author, item.name, ...item.files].join(' ').toLowerCase()
  return words.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}

/**
 * The files of an item made of the game's own: `chosen` (`sprites/<name>`, `sounds/<name>`) as
 * `read` gives them, its item.json, and a game.json with the tags its boxes have, when they have some.
 */
export async function itemFiles(
  about: { title: string; author: string; license: License },
  chosen: readonly string[],
  game: TagSettings,
  read: (path: string) => Promise<Uint8Array | null>,
): Promise<Map<string, Uint8Array>> {
  const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n')
  const files = new Map<string, Uint8Array>([[ITEM_FILE, text(about)]])
  const used = new Set<number>()
  for (const base of [...chosen].sort()) {
    for (const ext of base.startsWith(`${SPRITES_DIR}/`) ? ['json', 'png'] : ['json']) {
      const data = await read(`${base}.${ext}`)
      if (!data) throw new Error(`${base}.${ext} is not in the game folder any more`)
      files.set(`${base}.${ext}`, data)
    }
    if (base.startsWith(`${SPRITES_DIR}/`)) for (const tag of boxTags(parseMeta(new TextDecoder().decode(files.get(`${base}.json`)!)))) used.add(tag)
  }
  if (used.size) {
    files.set(SETTINGS_FILE, text({
      // The first slot always has a name; the others only when a box has their tag.
      tags: game.tags.map((name, i) => (i === 0 || used.has(i) ? name : '')),
      collide: game.collide.filter(([a, b]) => used.has(a) && used.has(b)),
    }))
  }
  return files
}

/**
 * The colors of an item that change in a game of this palette, each with the one it becomes:
 * the nearest to it, as the eye sees them (Oklab). See-through colors stay as they are, and so
 * does everything in a game whose palette has no opaque color.
 */
export function matchColors(sprites: readonly Sprite[], palette: readonly string[]): Map<Color, Color> {
  const inks = palette.map(hexToColor).filter(isOpaque).map((color) => ({ color, lab: labOf(color) }))
  const out = new Map<Color, Color>()
  if (!inks.length) return out
  const seen = new Set<Color>()
  for (const s of sprites) for (const f of s.frames) for (const c of f.data) seen.add(c)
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

/** Sprites in other colors (see `matchColors`): copies, the ones given stay as drawn. */
export function recolored(sprites: readonly Sprite[], colors: ReadonlyMap<Color, Color>): Sprite[] {
  return sprites.map((s) => {
    const frames = s.frames.map((f) => f.clone())
    for (const f of frames) replaceColors(f, colors)
    return { ...s, meta: structuredClone(s.meta), frames }
  })
}

/**
 * The names an item's files get in the game: their own, or when one is taken, all with the
 * same number after them (slime2, slime-hop2), so that they still read as a set.
 */
export function freeNames(names: readonly string[], isFree: (name: string) => boolean): Map<string, string> {
  for (let i = 1; ; i++) {
    const named = names.map((n) => [n, i === 1 ? n : `${n}${i}`] as const)
    if (named.every(([, to]) => isFree(to))) return new Map(named)
  }
}

/**
 * Takes the tags of an item's boxes into a game's: each by its name, a name the game lacks in
 * its first unused slot, where it collides with what it does in the item. How two tags the game had
 * already collide is the game's, and stays. `slots` gives the game's slot for the item's.
 */
export function fitTags(sprites: readonly Sprite[], item: TagSettings, game: TagSettings): TagSettings & { slots: Map<number, number> } {
  const tags = [...game.tags]
  const slots = new Map<number, number>()
  const added = new Set<number>()
  const used = new Set(sprites.flatMap((s) => s.meta.frames.flatMap((f) => (f.boxes ?? []).map((b) => b.tag))))
  for (const tag of [...used].sort((a, b) => a - b)) {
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

/** A sprite of an item as the game gets it: its name there, its boxes' tags the game's, and
 * the game's default layer (layers are the game's). */
export function fitSprite(sprite: Sprite, name: string, slots: ReadonlyMap<number, number>): Sprite {
  const meta = structuredClone(sprite.meta)
  delete meta.layer
  for (const f of meta.frames) {
    if (f.boxes) f.boxes = f.boxes.map((b) => ({ ...b, tag: slots.get(b.tag)! })).sort((a, b) => a.tag - b.tag)
  }
  return { ...sprite, name, meta }
}

/** The license that goes with each file of an item (<name>.license.txt): who made it, and what
 * changed, as CC BY asks. */
export function licenseText(item: StoreItem, changed: boolean): string {
  const { name, url } = LICENSES[item.license]
  return `"${item.title}" by ${item.author}, from the Lucarne store.\nLicense: ${name}, ${url}\n${changed ? "Changed: its colors are the game's.\n" : ''}`
}
