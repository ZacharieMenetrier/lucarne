// The groups of the board: frames that hold sprites, tilesets and fonts together, one level
// deep. On disk a group is a folder (sprites/farm/, see server/layout.mjs); on the board it is
// a frame, and one rule says who is in it: what is dropped with its middle in the frame.
//
// So the board always keeps to this, whatever moves (`tidy`):
// - What is in a group is whole inside its frame, and nothing else touches it.
// - Nothing on the board overlaps (layout.ts): neither two frames, nor two things.
//
// These functions change a copy of the board (`Arrangement`); the editor shows it, and keeps
// what changed as one step of undo.

import { rectContains, type Point, type Rect } from '../bitmap'
import { BOARD_GAP, shelfLayout } from '../board'
import { boundsOf, findFreeSpot, overlaps, resolveOverlaps } from '../layout'
import { groupKey, groupOfKey } from '../grouping'
import { packSquare } from './pack'

export interface Item {
  name: string
  rect: Rect
  /** The group it is in, "" for none. */
  group: string
}

export interface Arrangement {
  items: Item[]
  /** Each group's frame, by its name. */
  frames: Map<string, Rect>
}

/** Between the things of a group packed again, and around them: enough to tell them apart. */
const PACK_GAP = 4

const middle = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
const inside = (r: Rect, frame: Rect) => r.x >= frame.x && r.y >= frame.y && r.x + r.w <= frame.x + frame.w && r.y + r.h <= frame.y + frame.h
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by })

/** The group whose frame a point is in, "" for none. */
export function groupAt(frames: ReadonlyMap<string, Rect>, p: Point): string {
  for (const [name, frame] of frames) if (rectContains(frame, p)) return name
  return ''
}

/** The group a rectangle is in by the rule above: its middle's. */
export function groupUnder(frames: ReadonlyMap<string, Rect>, r: Rect): string {
  return groupAt(frames, middle(r))
}

/** The four rectangles around a frame: what is in it stops against them, as against a neighbor. */
export function walls(frame: Rect, thick = 1): Rect[] {
  const { x, y, w, h } = frame
  return [
    { x: x - thick, y: y - thick, w: w + 2 * thick, h: thick },
    { x: x - thick, y: y + h, w: w + 2 * thick, h: thick },
    { x: x - thick, y, w: thick, h },
    { x: x + w, y, w: thick, h },
  ]
}

/** The closest spot to `near` for a w × h rectangle in a frame, `gap` away from what is there; null when none is left. */
export function spotIn(frame: Rect, w: number, h: number, near: Point, taken: Rect[], gap: number): Point | null {
  if (w + 2 * gap > frame.w || h + 2 * gap > frame.h) return null
  // From inside the frame, no spot past walls this thick is closer than one inside.
  const start = {
    x: Math.min(Math.max(near.x, frame.x), frame.x + frame.w - w),
    y: Math.min(Math.max(near.y, frame.y), frame.y + frame.h - h),
  }
  const p = findFreeSpot(w, h, start, [...taken, ...walls(frame, frame.w + frame.h + w + h)], gap)
  return inside({ ...p, w, h }, frame) ? p : null
}

const rectsIn = (b: Arrangement, group: string, but?: string) => b.items.filter((i) => i.group === group && i.name !== but).map((i) => i.rect)

/** What a rectangle in no group cannot cover: the frames, and what is in none. */
export function obstacles(b: Arrangement, but?: string): Rect[] {
  return [...rectsIn(b, '', but), ...[...b.frames].filter(([name]) => groupKey(name) !== but).map(([, r]) => r)]
}

/**
 * A free spot for something new, near a point (its top left): in `group` (by default the one
 * its middle would be in), when there is room left in it, else outside every group.
 */
export function newSpot(b: Arrangement, w: number, h: number, near: Point, group = groupUnder(b.frames, { ...near, w, h })): Point {
  const frame = b.frames.get(group)
  if (frame) {
    const taken = rectsIn(b, group)
    const p = spotIn(frame, w, h, near, taken, BOARD_GAP) ?? spotIn(frame, w, h, near, taken, 0)
    if (p) return p
  }
  return findFreeSpot(w, h, near, obstacles(b), BOARD_GAP)
}

/** Drops something where it is: in the group its middle is in, or in none. False when that group has no room left: it goes beside it. */
export function drop(b: Arrangement, name: string): boolean {
  const item = b.items.find((i) => i.name === name)!
  const { rect } = item
  const group = groupUnder(b.frames, rect)
  const p = group ? spotIn(b.frames.get(group)!, rect.w, rect.h, rect, rectsIn(b, group, name), 0) : null
  item.group = p ? group : ''
  item.rect = { ...rect, ...(p ?? findFreeSpot(rect.w, rect.h, rect, obstacles(b, name), 0)) }
  return !group || p !== null
}

/** Drops a group where it is, with all it holds, or at the closest spot where it covers nothing. */
export function dropGroup(b: Arrangement, group: string) {
  const r = b.frames.get(group)!
  moveGroup(b, group, findFreeSpot(r.w, r.h, r, obstacles(b, groupKey(group)), 0))
}

export function moveGroup(b: Arrangement, group: string, to: Point) {
  const r = b.frames.get(group)!
  const dx = to.x - r.x
  const dy = to.y - r.y
  b.frames.set(group, { ...r, x: to.x, y: to.y })
  for (const i of b.items) if (i.group === group) i.rect = { ...i.rect, x: i.rect.x + dx, y: i.rect.y + dy }
}

/**
 * Puts things in a group from wherever they are, or out of theirs (""): in the room its frame
 * has, from its top left, then in rows under it, the frame growing to hold them. Unlike `drop`,
 * it always takes them: the group is named, not aimed at.
 */
export function putIn(b: Arrangement, names: readonly string[], group: string) {
  const joining = names.map((name) => b.items.find((i) => i.name === name)!).filter((i) => i.group !== group)
  for (const i of joining) i.group = group
  const frame = b.frames.get(group)
  if (frame) {
    const taken = b.items.filter((i) => i.group === group && !joining.includes(i)).map((i) => i.rect)
    const start = { x: frame.x + BOARD_GAP, y: frame.y + BOARD_GAP }
    const left = joining.filter((i) => {
      const p = spotIn(frame, i.rect.w, i.rect.h, start, taken, BOARD_GAP)
      if (p) taken.push((i.rect = { ...i.rect, ...p }))
      return !p
    })
    const rows = shelfLayout(left.map((i) => ({ name: i.name, w: i.rect.w, h: i.rect.h })), { x: start.x, y: frame.y + frame.h }, frame.w - 2 * BOARD_GAP)
    for (const i of left) i.rect = { ...i.rect, ...rows.get(i.name)! }
    b.frames.set(group, boundsOf([frame, ...left.map((i) => grown(i.rect, BOARD_GAP))])!)
  }
  tidy(b, frame ? groupKey(group) : null)
}

/** Packs what a group holds in a square, as small as it can, and its frame to that; its top left corner stays. */
export function repack(b: Arrangement, group: string) {
  const { x, y } = b.frames.get(group)!
  const mine = b.items.filter((i) => i.group === group)
  if (!mine.length) return
  const places = packSquare(mine.map((i) => ({ name: i.name, w: i.rect.w, h: i.rect.h })), PACK_GAP)
  for (const i of mine) {
    const p = places.get(i.name)!
    i.rect = { ...i.rect, x: x + PACK_GAP + p.x, y: y + PACK_GAP + p.y }
  }
  b.frames.set(group, grown(boundsOf(mine.map((i) => i.rect))!, PACK_GAP))
  tidy(b, groupKey(group))
}

/** A frame was drawn, or resized: what is in no group and has its middle in it joins, the rest it covers moves aside. */
export function setFrame(b: Arrangement, group: string, frame: Rect) {
  b.frames.set(group, frame)
  const joining = b.items.filter((i) => !i.group && groupUnder(b.frames, i.rect) === group)
  // Those whole inside first: they keep their places.
  joining.sort((x, y) => Number(inside(y.rect, frame)) - Number(inside(x.rect, frame)))
  for (const i of joining) {
    const p = spotIn(frame, i.rect.w, i.rect.h, i.rect, rectsIn(b, group), 0)
    if (!p) continue
    i.rect = { ...i.rect, ...p }
    i.group = group
  }
  tidy(b, groupKey(group))
}

/**
 * Puts the board back to its rules: in each group nothing overlaps, and its frame holds all of
 * it, growing if it must; then groups and what is in none move out of each other's way.
 * `first` (a name, or a group's key) keeps its place, the others move.
 */
export function tidy(b: Arrangement, first: string | null) {
  const byName = [...b.items].sort((x, y) => Number(y.name === first) - Number(x.name === first) || (x.name < y.name ? -1 : 1))
  for (const [group, frame] of b.frames) {
    const { kept, stuck } = separate(byName.filter((i) => i.group === group))
    const taken = kept.map((i) => i.rect)
    for (const { rect, ...item } of stuck) {
      const p = spotIn(frame, rect.w, rect.h, rect, taken, 0) ?? findFreeSpot(rect.w, rect.h, rect, taken, 0)
      const now = { ...rect, ...p }
      b.items.find((i) => i.name === item.name)!.rect = now
      taken.push(now)
    }
    b.frames.set(group, boundsOf([frame, ...taken])!)
  }
  const leads = first === null ? null : groupKey(byName.find((i) => i.name === first)?.group || '-')
  const blocks = [
    ...[...b.frames].map(([group, rect]) => ({ name: groupKey(group), rect })).sort((x, y) => (x.name < y.name ? -1 : 1)),
    ...byName.filter((i) => !i.group),
  ]
  const isFirst = (name: string) => name === first || name === leads
  blocks.sort((x, y) => Number(isFirst(y.name)) - Number(isFirst(x.name)))
  const { kept, stuck } = separate(blocks)
  for (const [name, p] of resolveOverlaps(kept.map((k) => k.rect), stuck)) {
    const group = groupOfKey(name)
    if (group !== null) moveGroup(b, group, p)
    else {
      const item = b.items.find((i) => i.name === name)!
      item.rect = { ...item.rect, ...p }
    }
  }
}

/** Those that keep their places, the first ones first, and those that overlap one of them. */
function separate<T extends { rect: Rect }>(list: T[]): { kept: T[]; stuck: T[] } {
  const kept: T[] = []
  const stuck: T[] = []
  for (const x of list) (kept.some((k) => overlaps(k.rect, x.rect)) ? stuck : kept).push(x)
  return { kept, stuck }
}

/**
 * The folders say who is in which group (`groupOf`), over the frames: another app moves files,
 * git brings some. What is in a group and not in its frame goes in it, and a group with no
 * frame gets one, where its things are, or under the board when others are among them.
 */
export function adopt(b: Arrangement, groupOf: (name: string) => string) {
  for (const i of b.items) i.group = groupOf(i.name)
  for (const group of new Set(b.items.map((i) => i.group))) {
    if (!group || b.frames.has(group)) continue
    const mine = b.items.filter((i) => i.group === group)
    const around = grown(boundsOf(mine.map((i) => i.rect))!, BOARD_GAP)
    if ([...b.frames.values(), ...b.items.filter((i) => i.group !== group).map((i) => i.rect)].some((r) => overlaps(r, around))) {
      const all = boundsOf([...b.frames.values(), ...b.items.map((i) => i.rect)])!
      const rows = shelfLayout(mine.map((i) => ({ name: i.name, w: i.rect.w, h: i.rect.h })), { x: all.x + BOARD_GAP, y: all.y + all.h + 4 * BOARD_GAP })
      for (const i of mine) i.rect = { ...i.rect, ...rows.get(i.name)! }
    }
    b.frames.set(group, grown(boundsOf(mine.map((i) => i.rect))!, BOARD_GAP))
  }
  for (const i of b.items) {
    const frame = b.frames.get(i.group)
    if (!frame || inside(i.rect, frame)) continue
    const { w, h } = i.rect
    // No room left: under what it holds, and `tidy` makes the frame hold it.
    const p = spotIn(frame, w, h, i.rect, rectsIn(b, i.group, i.name).filter((r) => inside(r, frame)), BOARD_GAP) ?? { x: frame.x + BOARD_GAP, y: frame.y + frame.h }
    i.rect = { ...i.rect, ...p }
  }
  tidy(b, null)
}
