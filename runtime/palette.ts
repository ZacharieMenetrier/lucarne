// The palette's shadows: each color of the palette has one, a color of the palette that the
// artist picks in the editor's color dialog (palette.json's `shadows`). They are art data: the
// pencil's Darker and Lighter follow them, and a game reads them to draw its own shadows. The
// engine draws nothing with them; it draws the art as saved (see decisions/drawing.md).
//
// Any color of the palette may be a shadow and have one, see-through colors (#rrggbbaa)
// included, either way round. A color with no shadow chosen gets a guess: the next darker
// color among the palette's colors of its own opacity.

/**
 * Each color of a palette and its shadow (lowercase "#rrggbb" or "#rrggbbaa" both): the one
 * `chosen` (palette.json's `shadows`, set in the editor) when it is a color of the palette,
 * else the guess of `darkerIn` among the colors of the same opacity. A color may be its own
 * shadow. The game and the editor both read shadows from here, so they always agree, and a
 * palette written by hand, without shadows, still works.
 */
export function shadowsOf(palette: readonly string[], chosen: Readonly<Record<string, string>> = {}): Record<string, string> {
  const colors = palette.map((c) => c.toLowerCase()).filter((c) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(c))
  const guesses = new Map<string, (rgb: number) => number>()
  const guessOf = (alpha: string) => {
    let g = guesses.get(alpha)
    if (!g) guesses.set(alpha, (g = darkerIn(colors.filter((c) => alphaOf(c) === alpha))))
    return g
  }
  const shadows: Record<string, string> = {}
  for (const c of colors) {
    const s = chosen[c]?.toLowerCase()
    const alpha = alphaOf(c)
    shadows[c] = s && colors.includes(s) ? s : '#' + guessOf(alpha)(rgbOf(c)).toString(16).padStart(6, '0') + alpha
  }
  return shadows
}

/** A color's opacity as written: '' for an opaque color, its last two digits otherwise. */
function alphaOf(hex: string) {
  return hex.length === 9 ? hex.slice(7) : ''
}

function rgbOf(hex: string) {
  return parseInt(hex.replace('#', '').slice(0, 6), 16)
}

/**
 * The guess of a shadow, for any color: the next darker color of a palette: of the palette's colors darker than it,
 * the closest to it. In a ramp, that is the one just below; in a palette of several hues, the
 * darker shade of the same hue, rather than a darker color of another one. The darkest color
 * stays as it is: nothing in the palette is darker. Distances and lightness are measured in
 * Oklab, where they match what the eye sees. Without a palette, half as bright. Colors are
 * compared by their red, green and blue only: give it colors of one opacity.
 */
export function darkerIn(palette: readonly string[]): (rgb: number) => number {
  if (!palette.length) return halve
  const colors = palette.map((hex) => {
    const rgb = rgbOf(hex)
    return { rgb, lab: oklab(rgb) }
  })
  return (rgb) => {
    const lab = oklab(rgb)
    let best = rgb
    let bestDistance = Infinity
    for (const c of colors) {
      // Darker by a visible step: a color barely darker is the same color.
      if (c.lab[0] > lab[0] - 0.02) continue
      const d = (c.lab[0] - lab[0]) ** 2 + (c.lab[1] - lab[1]) ** 2 + (c.lab[2] - lab[2]) ** 2
      if (d < bestDistance) {
        bestDistance = d
        best = c.rgb
      }
    }
    return best
  }
}

function halve(rgb: number) {
  return (rgb >> 1) & 0x7f7f7f
}

/** A color (0xrrggbb) in Oklab: lightness, then two axes of hue, as the eye sees them. */
export function oklab(rgb: number): [number, number, number] {
  const lin = (v: number) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const r = lin(rgb >> 16)
  const g = lin((rgb >> 8) & 255)
  const b = lin(rgb & 255)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
