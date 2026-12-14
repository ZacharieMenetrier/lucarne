// Simplifying a palette: fewer colors, each color removed turned into one that stays, in every
// sprite, tileset and font (the palette dialog's Simplify, see palettepanel.ts).
//
// Only colors the palette already has are kept: none is made up. Averaging colors (k-means,
// median cut) makes new ones, and greys a palette out: the bright accent and the white of a
// highlight, a few pixels each, are the first lost in an average. Here a color goes at a time,
// into another one still there, the cheapest first. What a step costs is how far every color
// that changes moves, weighed:
//
// - A color weighs 1, as one choice of the palette, and 1 more for each doubling of its
//   pixels in the game's images. So a color no image uses is the cheapest to lose, but not
//   free: two twins drawn a lot merge before two colors far apart that nothing uses yet, and
//   the palette left still has its hues to draw with.
// - A color that took others in carries them: they move with it, and count. So no color
//   becomes a hub that every other one turns into (a grey in the middle of every hue).
// - Of two colors, the one that goes is the one whose colors move least: the less drawn.
//
// A color far from every other one (a highlight) stays, however few pixels it has. Distances
// are measured in Oklab, where they match what the eye sees (as shadows are guessed,
// runtime/palette.ts). Each step depends only on those before it, never on how many colors are
// wanted: `mergeOrder` is worked out once, and every count is how far along it to go.

import { oklab } from '../../../runtime/palette'

/** One step: `removed` turns into `into`, a color still in the palette then. */
export interface Merge {
  removed: string
  into: string
}

/** A palette simplified: the colors it keeps, and each color removed with the color it becomes. */
export interface Simplified {
  colors: string[]
  merged: Map<string, string>
}

const INK = /^#[0-9a-f]{6}$/i

/**
 * Every color but one, in the order they go, each with the color it turns into: `usage` is how
 * many pixels of each color (#rrggbb) the game's images hold. See-through colors (#rrggbbaa)
 * are not inks: they stay, and nothing turns into them.
 */
export function mergeOrder(palette: readonly string[], usage: Readonly<Record<string, number>>): Merge[] {
  const inks = palette.filter((c) => INK.test(c))
  const labs = inks.map((hex) => oklab(parseInt(hex.slice(1), 16)))
  const weight = inks.map((hex) => 1 + Math.log2(1 + (usage[hex.toLowerCase()] ?? 0)))
  // Squared distances between every two colors, worked out once.
  const d = labs.map((a) => labs.map((b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2))
  // The colors still there, each with the colors that turned into it (itself first).
  const groups = new Map<number, number[]>(inks.map((_, i) => [i, [i]]))

  const order: Merge[] = []
  while (groups.size > 1) {
    let best = Infinity
    let goes = -1
    let into = -1
    for (const [b, members] of groups) {
      for (const c of groups.keys()) {
        if (c === b) continue
        // Every color of b's moves from b to c. Ties: the later color goes, into the earlier.
        let cost = 0
        for (const m of members) cost += weight[m] * (d[m][c] - d[m][b])
        if (cost < best || (cost === best && b > goes)) {
          best = cost
          goes = b
          into = c
        }
      }
    }
    groups.get(into)!.push(...groups.get(goes)!)
    groups.delete(goes)
    order.push({ removed: inks[goes], into: inks[into] })
  }
  return order
}

/**
 * The palette with `count` colors left, going along `order` (from `mergeOrder`): the colors
 * kept, in their order, and each color removed with the color it ends as (a color that turned
 * into one removed later ends as what that one turned into).
 */
export function simplify(palette: readonly string[], order: readonly Merge[], count: number): Simplified {
  const steps = order.slice(0, Math.max(0, palette.length - count))
  const into = new Map(steps.map((m) => [m.removed, m.into]))
  const end = (c: string): string => {
    const next = into.get(c)
    return next === undefined ? c : end(next)
  }
  return {
    colors: palette.filter((c) => !into.has(c)),
    merged: new Map(steps.map((m) => [m.removed, end(m.removed)])),
  }
}

/**
 * The shadows of a simplified palette: a shadow removed is the color it turned into. A color
 * whose shadow turned into itself takes that shadow's own shadow, and so on down its ramp: the
 * light grey whose grey went into it shades to the dark grey under them, not to whatever
 * darker color is nearest. Where the ramp ends in the color itself, it has none chosen: it
 * gets the guess (`shadowsOf`). A color that was its own shadow stays so.
 */
export function simplifiedShadows(shadows: Readonly<Record<string, string>>, s: Simplified): Record<string, string> {
  const end = (c: string) => s.merged.get(c) ?? c
  const out: Record<string, string> = {}
  for (const c of s.colors) {
    let shadow = shadows[c]
    if (shadow === c) out[c] = c
    const seen = new Set([c])
    while (shadow !== undefined && end(shadow) === c && !seen.has(shadow)) {
      seen.add(shadow)
      shadow = shadows[shadow]
    }
    if (shadow !== undefined && end(shadow) !== c) out[c] = end(shadow)
  }
  return out
}
