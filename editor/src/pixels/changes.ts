// What the undo of the pixel board keeps: each change, as what it was before and after, and
// what is done with any of them (editor.ts makes them and applies them).

import type { Bitmap, Point, Rect } from '../bitmap'
import type { FramePoints, SpriteBox, SpriteMeta, TileAnimation, TileBox, TileLayer } from '../sprite'

/** Frame list of a sprite, for undoing changes to its structure. */
export interface FrameState {
  frames: Bitmap[]
  durations: number[]
  /** Each frame's points, if the sprite has some. */
  points: (FramePoints | undefined)[]
  /** Each frame's boxes, if the sprite has some. */
  boxes: (SpriteBox[] | undefined)[]
  frame: number
}

/** A whole sprite, for undoing its change on disk. */
export interface SpriteState {
  frames: Bitmap[]
  meta: SpriteMeta
}

/**
 * The palette as undo keeps it: its colors, each one's shadow, and the rows it is laid out in
 * (board.json's `paletteRows`, null: as many as its colors take).
 */
export interface PaletteState {
  colors: string[]
  shadows: Record<string, string>
  rows: number | null
}

/** One undoable change. Pixel changes are for frame f of a sprite. */
export type Change =
  | { kind: 'palette'; before: PaletteState; after: PaletteState }
  | { kind: 'pixels'; name: string; f: number; before: Bitmap; after: Bitmap }
  | { kind: 'place'; name: string; from: Point; to: Point }
  /** A group's frame: made (no `before`), taken away (no `after`), moved or resized. */
  | { kind: 'frame'; group: string; before: Rect | null; after: Rect | null }
  | { kind: 'frames'; name: string; before: FrameState; after: FrameState }
  | { kind: 'origin'; name: string; before: Point | null; after: Point | null }
  | { kind: 'points'; name: string; before: (FramePoints | undefined)[]; after: (FramePoints | undefined)[] }
  | { kind: 'tileBoxes'; name: string; before: TileBox[]; after: TileBox[] }
  | { kind: 'tileLayers'; name: string; before: TileLayer[]; after: TileLayer[] }
  | { kind: 'spriteLayer'; name: string; before: string | undefined; after: string | undefined }
  | { kind: 'tileAnimations'; name: string; before: TileAnimation[]; after: TileAnimation[] }
  | { kind: 'spriteBoxes'; name: string; before: (SpriteBox[] | undefined)[]; after: (SpriteBox[] | undefined)[] }
  | { kind: 'placeable'; name: string; after: boolean }
  | { kind: 'characters'; name: string; before: string; after: string }
  | { kind: 'sprite'; name: string; before: SpriteState; after: SpriteState }
  | { kind: 'group'; items: Change[] }

/** A copy of a sprite's frames and meta. */
export function spriteState(s: SpriteState): SpriteState {
  return { frames: s.frames.map((b) => b.clone()), meta: structuredClone(s.meta) }
}

export function sameState(a: SpriteState, b: SpriteState) {
  return JSON.stringify(a.meta) === JSON.stringify(b.meta) &&
    a.frames.length === b.frames.length &&
    a.frames.every((f, i) => {
      const o = b.frames[i]
      return f.width === o.width && f.height === o.height && f.data.every((v, j) => v === o.data[j])
    })
}

export function renameChange(c: Change, rename: (name: string) => string | null): Change | null {
  return eachChange(c, (c) => {
    if (c.kind === 'palette' || c.kind === 'frame') return c
    const name = rename(c.name)
    return name === null ? null : { ...c, name }
  })
}

/** A change rewritten, each of a group's items through `fn`; null drops one (a group left empty too). */
export function eachChange(c: Change, fn: (c: Exclude<Change, { kind: 'group' }>) => Change | null): Change | null {
  if (c.kind !== 'group') return fn(c)
  const items = c.items.map((i) => eachChange(i, fn)).filter((i): i is Change => i !== null)
  return items.length ? { kind: 'group', items } : null
}

/** What a change takes in memory, for History: its copies of pixels, and about 100 bytes
 * for the rest of it (a few numbers, a name), or for each box of a tileset. */
export function changeBytes(c: Change): number {
  const pixels = (frames: Bitmap[]) => frames.reduce((sum, b) => sum + b.data.byteLength, 0)
  switch (c.kind) {
    case 'group':
      return c.items.reduce((sum, item) => sum + changeBytes(item), 0)
    case 'pixels':
      return 100 + c.before.data.byteLength + c.after.data.byteLength
    case 'frames':
    case 'sprite':
      return 100 + pixels(c.before.frames) + pixels(c.after.frames)
    case 'tileAnimations':
      return 100 * (1 + c.before.length + c.after.length) + 20 * [...c.before, ...c.after].reduce((n, a) => n + a.frames.length, 0)
    case 'tileBoxes':
    case 'tileLayers':
      return 100 * (1 + c.before.length + c.after.length)
    default:
      return 100
  }
}
