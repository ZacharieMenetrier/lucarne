// The board: where each sprite sits, so they can all be seen side by side.
// Saved in board.json, one line per sprite for clean Git diffs:
//
//   {
//     "version": 1,
//     "background": "#2a2a33",
//     "paletteRows": 3,
//     "sprites": {
//       "hero": { "x": 0, "y": 0 },
//       "slime": { "x": 24, "y": 0 }
//     }
//   }
//
// Coordinates are in sprite pixels. "background" is the board color chosen
// for this game (absent: the editor's default). "paletteRows" is how many rows
// the palette is laid out in (absent: 3). Only the editor reads this file.

import type { Point } from './bitmap'
import { isHex } from './color'

export type Placements = Map<string, Point>

export interface BoardFile {
  placements: Placements
  /** Board color, "#rrggbb", or null for the editor's default. */
  background: string | null
  /** Rows the palette is laid out in, or null for the default. */
  paletteRows: number | null
}

/** Space kept between sprites placed automatically, in sprite pixels. */
export const BOARD_GAP = 8

export function parseBoard(text: string): BoardFile {
  const raw = JSON.parse(text) as { background?: unknown; paletteRows?: unknown; sprites?: Record<string, { x?: unknown; y?: unknown }> }
  const placements: Placements = new Map()
  const sprites = raw?.sprites
  if (sprites && typeof sprites === 'object') {
    for (const [name, p] of Object.entries(sprites)) {
      if (Number.isInteger(p?.x) && Number.isInteger(p?.y)) placements.set(name, { x: p.x as number, y: p.y as number })
    }
  }
  const bg = raw?.background
  const background = typeof bg === 'string' && isHex(bg) ? `#${bg.trim().replace('#', '').slice(0, 6).toLowerCase()}` : null
  const rows = raw?.paletteRows
  const paletteRows = Number.isInteger(rows) && (rows as number) >= 1 ? (rows as number) : null
  return { placements, background, paletteRows }
}

export function serializeBoard({ placements, background, paletteRows }: BoardFile): string {
  const lines = [...placements.keys()]
    .sort()
    .map((name) => {
      const p = placements.get(name)!
      return `    ${JSON.stringify(name)}: { "x": ${p.x}, "y": ${p.y} }`
    })
  const body = lines.length ? `\n${lines.join(',\n')}\n  ` : ''
  const bg = background ? `\n  "background": ${JSON.stringify(background)},` : ''
  const rows = paletteRows ? `\n  "paletteRows": ${paletteRows},` : ''
  return `{\n  "version": 1,${bg}${rows}\n  "sprites": {${body}}\n}\n`
}

/**
 * Lays sprites out in rows, left to right, starting at `origin`.
 * Used for sprites that have no position yet (first opening, files added by hand).
 */
export function shelfLayout(items: { name: string; w: number; h: number }[], origin: Point, gap = BOARD_GAP): Placements {
  const out: Placements = new Map()
  if (!items.length) return out
  const area = items.reduce((sum, i) => sum + (i.w + gap) * (i.h + gap), 0)
  const maxWidth = Math.max(Math.ceil(Math.sqrt(area) * 1.6), ...items.map((i) => i.w))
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
