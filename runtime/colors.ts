// The colors a game draws with, as it writes them: "#rgb", "#rgba", "#rrggbb", "#rrggbbaa"
// (the palette's own form), or "rgb(r, g, b)" and "rgba(r, g, b, a)" (a fade computed in code,
// `a` from 0 to 1). The screen checks a color where it is drawn (screen.ts), so a color the
// engine cannot draw fails at the game's line; the painters read it here, once per color.
//
// Nothing else of CSS: the screen is drawn by WebGL, which knows no names ("red") and no other
// notations, and one way to write a color is enough.

/** A color as the painters take it: red, green, blue and opacity, each from 0 to 1, straight. */
export type Rgba = readonly [number, number, number, number]

const parsed = new Map<string, Rgba | null>()

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const FUNCTION = /^rgba?\(\s*([^)]*)\)$/i

/** The color a string writes, or null when the engine does not read it. */
export function colorOf(css: string): Rgba | null {
  let c = parsed.get(css)
  if (c !== undefined) return c
  c = parse(css)
  // A fade writes a new string on every update: what is kept stays bounded.
  if (parsed.size > 4096) parsed.clear()
  parsed.set(css, c)
  return c
}

/** Throws unless the engine can draw a color: `what` names the call ("screen.rect"). */
export function checkColor(css: unknown, what: string): void {
  if (typeof css === 'string' && colorOf(css)) return
  throw new Error(`${what}: ${JSON.stringify(css)} is not a color. Write "#rrggbb", "#rrggbbaa" (see-through), or rgba(r, g, b, a) with a from 0 to 1.`)
}

function parse(css: string): Rgba | null {
  const s = css.trim()
  const hex = HEX.exec(s)
  if (hex) {
    let h = hex[1]
    if (h.length <= 4) h = [...h].map((d) => d + d).join('')
    if (h.length === 6) h += 'ff'
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
    return [n(0), n(2), n(4), n(6)]
  }
  const fn = FUNCTION.exec(s)
  if (!fn) return null
  const parts = fn[1].split(',').map((p) => p.trim())
  if (parts.length !== 3 && parts.length !== 4) return null
  const nums = parts.map(Number)
  if (nums.some((n) => !Number.isFinite(n)) || parts.some((p) => p === '')) return null
  const [r, g, b] = nums.map((n) => Math.min(255, Math.max(0, Math.round(n))) / 255)
  // On 8 bits, as a canvas keeps it, so a fade looks the same wherever it is painted.
  const a = parts.length === 4 ? Math.round(Math.min(1, Math.max(0, nums[3])) * 255) / 255 : 1
  return [r, g, b, a]
}
