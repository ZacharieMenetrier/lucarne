// Tags: what each box drawn on the art is, and which ones collide.
//
// Every box drawn on the art, on a sprite's frame or on a tile, has a tag: the image card's
// Boxes list names each box by its tag, a new name becoming a tag of the game. A game has 32
// tag slots, the Unity way: the art keeps a box's slot (its index), game.json keeps the slots'
// names, so renaming a tag keeps every box that has it. A slot without a name is unused. Slot
// 0 always has one: it is the default tag ("solid" unless renamed), of the boxes written in
// code without a tag.
//
// The collision matrix (game.json's `collide`, set on the Settings page) says which tags block
// each other: only for physics, the boxes that `move` and `canReach` stop at (actors' `box`,
// tiles, placed sprites). It is symmetric: water blocks a walker exactly when a walker is
// blocked by water. By default only the first tag collides with itself. Queries never look at
// it: `touching()` and `actorsIn()` find what they are asked for.
//
//   game.json   { …, "tags": ["solid", "water", "flying"], "collide": [[0, 0], [0, 1]] }
//
// Code names tags by their names: `sprite('hero').box('solid')`, `this.occupy('hurt', …)`.
// `lucarne dev` writes the game's tag names into its lucarne.d.ts, so a misspelled one is a
// type error; the engine checks them again as the game runs.

/**
 * A tag's name, as the image card's Boxes list names it. In a game folder, lucarne.d.ts lists the
 * game's own (see server/gametypes.mjs): `'solid' | 'water' | 'hurt'`.
 */
export type Tag = string

/** How many tag slots a game has: each tag is one bit of a mask. */
export const TAG_SLOTS = 32

/** The name of slot 0 in a game that never renamed it. */
export const DEFAULT_TAG = 'solid'

/** Tags as game.json holds them: the names by slot ('' unused), the pairs that collide. */
export interface TagSettings {
  tags: string[]
  collide: [number, number][]
}

/** A tag's name: one word, as the code writes it (letters, digits, `-`, `_`). */
export function isTagName(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)
}

let names: string[] = [DEFAULT_TAG]
let slots = new Map<string, number>([[DEFAULT_TAG, 0]])
/** For each slot, the slots it collides with, as a mask. */
let masks = new Uint32Array(TAG_SLOTS)
masks[0] = 1

/** Called by `loadGame`, before the game's code runs: the game's tags and its matrix. */
export function setTags({ tags, collide }: TagSettings) {
  names = [...tags]
  slots = new Map()
  names.forEach((n, i) => n && slots.set(n, i))
  masks = new Uint32Array(TAG_SLOTS)
  for (const [a, b] of collide) {
    masks[a] |= bit(b)
    masks[b] |= bit(a)
  }
}

/** A slot's bit in a mask. */
export function bit(slot: number) {
  return (1 << slot) >>> 0
}

/** The slots a slot collides with, as a mask (0: it goes through everything). */
export function collidesWith(slot: number) {
  return masks[slot]
}

/** A slot's name, or `#n` for an unused one (a box drawn with a tag renamed to nothing since). */
export function tagName(slot: number) {
  return names[slot] || `#${slot}`
}

/** The slot of a tag named in code; throws, saying `where`, for a name the game has not. */
export function tagSlot(name: unknown, where: string): number {
  const s = typeof name === 'string' ? slots.get(name) : undefined
  if (s === undefined) {
    const known = names.filter(Boolean).map((n) => JSON.stringify(n)).join(', ')
    throw new Error(`${where}: there is no tag ${JSON.stringify(name)} (the tags: ${known}). Tags are named in the image card's Boxes, on the Pixels page.`)
  }
  return s
}

/** The tags as game.json holds them, read tolerantly: a name that is no word, or twice, is unused. */
export function parseTags(raw: Record<string, unknown>): TagSettings {
  const tags: string[] = []
  const seen = new Set<string>()
  const list = Array.isArray(raw.tags) ? raw.tags.slice(0, TAG_SLOTS) : []
  list.forEach((n, i) => {
    const ok = typeof n === 'string' && isTagName(n) && !seen.has(n)
    tags[i] = ok ? n : ''
    if (ok) seen.add(n)
  })
  if (!tags[0]) tags[0] = seen.has(DEFAULT_TAG) ? 'tag0' : DEFAULT_TAG
  while (tags.length > 1 && !tags[tags.length - 1]) tags.pop()
  const collide = Array.isArray(raw.collide) ? normalCollide(raw.collide) : ([[0, 0]] as [number, number][])
  return { tags, collide }
}

/** Pairs of slots, each once, the lower first, in order: what game.json keeps. */
export function normalCollide(pairs: unknown[]): [number, number][] {
  const slot = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < TAG_SLOTS
  const out = new Map<number, [number, number]>()
  for (const p of pairs) {
    if (!Array.isArray(p) || p.length !== 2 || !slot(p[0]) || !slot(p[1])) continue
    const a = Math.min(p[0], p[1])
    const b = Math.max(p[0], p[1])
    out.set(a * TAG_SLOTS + b, [a, b])
  }
  return [...out.entries()].sort((x, y) => x[0] - y[0]).map((e) => e[1])
}
