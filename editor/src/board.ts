// The board: where each sprite sits, so they can all be seen side by side.
// Saved in board.json, one line per sprite for clean Git diffs:
//
//   {
//     "version": 1,
//     "background": "#2a2a33",
//     "paletteRows": 3,
//     "groups": {
//       "forest": { "x": 0, "y": 40, "width": 120, "height": 64 }
//     },
//     "sprites": {
//       "hero": { "x": 0, "y": 0 },
//       "slime": { "x": 24, "y": 0 }
//     }
//   }
//
// Coordinates are in sprite pixels. "background" is the board color chosen
// for this game (absent: the editor's default). "paletteRows" is how many rows
// the palette is laid out in (absent: 3). "groups" is each group's frame (absent: none); who is
// in one is said by the folders (sprites/forest/, see server/layout.mjs), never here. Only the
// editor reads this file.

import type { Point, Rect } from './bitmap'
import { isHex } from './color'
import { NAME_RE } from '../../server/names.mjs'

export type Placements = Map<string, Point>

export interface BoardFile {
  placements: Placements
  /** The frame of each group, by its name. */
  groups: Map<string, Rect>
  /** Board color, "#rrggbb", or null for the editor's default. */
  background: string | null
  /** Rows the palette is laid out in, or null for the default. */
  paletteRows: number | null
}

/** Space kept between sprites placed automatically, in sprite pixels. */
export const BOARD_GAP = 8

export function parseBoard(text: string): BoardFile {
  const raw = JSON.parse(text) as {
    background?: unknown
    paletteRows?: unknown
    sprites?: Record<string, { x?: unknown; y?: unknown }>
    groups?: Record<string, { x?: unknown; y?: unknown; width?: unknown; height?: unknown }>
  }
  const placements: Placements = new Map()
  const sprites = raw?.sprites
  if (sprites && typeof sprites === 'object') {
    for (const [name, p] of Object.entries(sprites)) {
      if (Number.isInteger(p?.x) && Number.isInteger(p?.y)) placements.set(name, { x: p.x as number, y: p.y as number })
    }
  }
  const groups = new Map<string, Rect>()
  if (raw?.groups && typeof raw.groups === 'object') {
    for (const [name, r] of Object.entries(raw.groups)) {
      const [x, y, w, h] = [r?.x, r?.y, r?.width, r?.height] as number[]
      if (NAME_RE.test(name) && [x, y, w, h].every(Number.isInteger) && w > 0 && h > 0) groups.set(name, { x, y, w, h })
    }
  }
  const bg = raw?.background
  const background = typeof bg === 'string' && isHex(bg) ? `#${bg.trim().replace('#', '').slice(0, 6).toLowerCase()}` : null
  const rows = raw?.paletteRows
  const paletteRows = Number.isInteger(rows) && (rows as number) >= 1 ? (rows as number) : null
  return { placements, groups, background, paletteRows }
}

export function serializeBoard({ placements, groups, background, paletteRows }: BoardFile): string {
  const lines = [...placements.keys()]
    .sort()
    .map((name) => {
      const p = placements.get(name)!
      return `    ${JSON.stringify(name)}: { "x": ${p.x}, "y": ${p.y} }`
    })
  const body = lines.length ? `\n${lines.join(',\n')}\n  ` : ''
  const bg = background ? `\n  "background": ${JSON.stringify(background)},` : ''
  const rows = paletteRows ? `\n  "paletteRows": ${paletteRows},` : ''
  const frames = [...groups.keys()].sort().map((name) => {
    const r = groups.get(name)!
    return `    ${JSON.stringify(name)}: { "x": ${r.x}, "y": ${r.y}, "width": ${r.w}, "height": ${r.h} }`
  })
  const grouped = frames.length ? `\n  "groups": {\n${frames.join(',\n')}\n  },` : ''
  return `{\n  "version": 1,${bg}${rows}${grouped}\n  "sprites": {${body}}\n}\n`
}

/**
 * Lays sprites out in rows, left to right, starting at `origin`.
 * Used for sprites that have no position yet (first opening, files added by hand), and for
 * those a group has no room for (`width`: its own).
 */
export function shelfLayout(items: { name: string; w: number; h: number }[], origin: Point, width?: number): Placements {
  const gap = BOARD_GAP
  const out: Placements = new Map()
  if (!items.length) return out
  const area = items.reduce((sum, i) => sum + (i.w + gap) * (i.h + gap), 0)
  const maxWidth = Math.max(width ?? Math.ceil(Math.sqrt(area) * 1.6), ...items.map((i) => i.w))
  let x = origin.x
  let y = origin.y
  let rowHeight = 0
  for (const item of items) {
    if (x > origin.x && x - origin.x + item.w > maxWidth) {
      x = origin.x
      y += rowHeight + gap
      rowHeight = 0
    }
    out.set(item.name, { x, y })
    x += item.w + gap
    rowHeight = Math.max(rowHeight, item.h)
  }
  return out
}
