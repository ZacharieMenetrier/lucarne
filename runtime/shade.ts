// Shade: the pixels of a sprite or a tile that are its shadow. They are painted with the
// editor's shade ink, and saved as black at half opacity, so any other tool shows them as a
// shadow too. Any pixel neither opaque nor empty is shade.
//
// The game does not draw them half black: what lies under a shadow takes its color's shadow,
// a color of the palette that the artist picks for each color in the editor (`shadowsOf`), so
// the screen keeps to the palette's colors and each hue darkens along its own ramp.
//
// How (see screen.ts): while the world draws, everything is drawn as usual, and the shade of
// what each layer draws on a mask (see layers.ts). When a layer is drawn, what is drawn so far
// is drawn again where its mask is: the ground and the tiles with darker pictures, the actors
// as they are. So a shadow falls on the ground and the tiles of its layer and the layers under
// it, never on an actor, the layers above cover it, and two shadows that overlap make one
// shadow, not a darker one.
//
// The darker pictures are made once for each picture, with its pixels read once: nothing is
// read back from the screen, which is as large as the display.

/** How the editor saves a shade pixel: black, at this opacity. */
export const SHADE_ALPHA = 128

/** A picture split in two: its ink (opaque pixels) and its shade (opaque on a mask). */
interface Split {
  ink: OffscreenCanvas
  shade: OffscreenCanvas
}

/** Each picture's split, or null for one without shade (most of them). Never stale: a picture's pixels don't change. */
const splits = new WeakMap<object, Split | null>()
/** Each picture's darker copy, for the palette of the game loaded. */
let darks = new WeakMap<object, CanvasImageSource>()
/** A color's shadow (0xrrggbb): the palette's choice for its colors, a guess for any other. */
let darker: (rgb: number) => number = darkerIn([])
let darkerByColor = new Map<number, number>()
let anyShade = false

/**
 * Called by `loadGame`: the palette, each color's shadow (palette.json's `shadows`), and every
 * sprite and tileset of the game. When none has shade, the world is drawn as it always was,
 * without layers.
 */
export function setShade(palette: readonly string[], shadows: Readonly<Record<string, string>>, sheets: readonly CanvasImageSource[]) {
  const chosen = new Map(Object.entries(shadowsOf(palette, shadows)).map(([c, s]) => [rgbOf(c), rgbOf(s)]))
  const guess = darkerIn(palette)
  darker = (rgb) => chosen.get(rgb) ?? guess(rgb)
  darkerByColor = new Map()
  darks = new WeakMap()
  anyShade = false
  for (const s of sheets) if (splitOf(s)) anyShade = true
}

/** Does any sprite or tileset of the game have shade? */
export function gameHasShade() {
  return anyShade
}

/** A picture's ink and shade, or null when it has no shade (or its pixels cannot be read). */
export function splitOf(image: CanvasImageSource): Split | null {
  const known = splits.get(image)
  if (known !== undefined) return known
  const split = makeSplit(image)
  splits.set(image, split)
  return split
}

/** A picture with every opaque pixel in its shadow color (made once, then kept). */
export function darkOf(image: CanvasImageSource): CanvasImageSource {
  const known = darks.get(image)
  if (known) return known
  const pixels = pixelsOf(image)
  let dark: CanvasImageSource = image
  if (pixels) {
    const d = pixels.data
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] !== 255) continue
      const c = darkerColor((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])
      d[i] = c >> 16
      d[i + 1] = (c >> 8) & 255
      d[i + 2] = c & 255
    }
    dark = canvasOf(pixels)
  }
  darks.set(image, dark)
  return dark
}

/** A CSS color in its shadow color: hex colors only, any other stays as it is. */
export function darkCss(color: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return color
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return '#' + darkerColor(parseInt(h, 16)).toString(16).padStart(6, '0')
}

function darkerColor(rgb: number) {
  let c = darkerByColor.get(rgb)
  if (c === undefined) {
    c = darker(rgb)
    darkerByColor.set(rgb, c)
  }
  return c
}

/**
 * Each color of a palette and its shadow ("#rrggbb" both): the one `chosen` (palette.json's
 * `shadows`, set in the editor) when it is a color of the palette, else the guess of
 * `darkerIn`. A color may be its own shadow: shade does not change it. See-through colors
 * (#rrggbbaa) are not inks, and have none. The game and the editor both read shadows from
 * here, so they always agree, and a palette written by hand, without shadows, still works.
 */
export function shadowsOf(palette: readonly string[], chosen: Readonly<Record<string, string>> = {}): Record<string, string> {
  const inks = palette.map((c) => c.toLowerCase()).filter((c) => /^#[0-9a-f]{6}$/.test(c))
  const guess = darkerIn(inks)
  const shadows: Record<string, string> = {}
  for (const c of inks) {
    const s = chosen[c]?.toLowerCase()
    shadows[c] = s && inks.includes(s) ? s : '#' + guess(rgbOf(c)).toString(16).padStart(6, '0')
  }
  return shadows
}

function rgbOf(hex: string) {
  return parseInt(hex.replace('#', '').slice(0, 6), 16)
}

/**
 * The guess of a shadow, for any color: the next darker color of a palette: of the palette's colors darker than it,
 * the closest to it. In a ramp, that is the one just below; in a palette of several hues, the
 * darker shade of the same hue, rather than a darker color of another one. The darkest color
 * stays as it is: nothing in the palette is darker. Distances and lightness are measured in
 * Oklab, where they match what the eye sees. Without a palette, half as bright.
 */
export function darkerIn(palette: readonly string[]): (rgb: number) => number {
  if (!palette.length) return halve
  const colors = palette.map((hex) => {
    const rgb = parseInt(hex.replace('#', '').slice(0, 6), 16)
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

function makeSplit(image: CanvasImageSource): Split | null {
  const pixels = pixelsOf(image)
  if (!pixels) return null
  const shade = splitPixels(pixels.data)
  if (!shade) return null
  return { ink: canvasOf(pixels), shade: canvasOf(new ImageData(shade, pixels.width, pixels.height)) }
}

/**
 * Splits RGBA pixels in place: `data` keeps the ink (opaque pixels), and the shade is
 * returned as a mask, opaque where a pixel was shade. Null, and `data` untouched, when no
 * pixel is shade.
 */
export function splitPixels(data: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> | null {
  let mask: Uint8ClampedArray<ArrayBuffer> | null = null
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a === 0 || a === 255) continue
    mask ??= new Uint8ClampedArray(data.length)
    mask[i + 3] = 255
    data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0
  }
  return mask
}

/** A picture's pixels, or null where they cannot be read (the tests' fake canvases). */
function pixelsOf(image: CanvasImageSource): ImageData | null {
  const { width, height } = image as { width?: number; height?: number }
  if (typeof OffscreenCanvas === 'undefined' || !width || !height) return null
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!ctx || typeof ctx.getImageData !== 'function') return null
  ctx.drawImage(image, 0, 0)
  return ctx.getImageData(0, 0, width, height)
}

function canvasOf(pixels: ImageData): OffscreenCanvas {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height)
  canvas.getContext('2d')!.putImageData(pixels, 0, 0)
  return canvas
}
