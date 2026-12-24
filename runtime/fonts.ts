// The game's fonts (fonts/<name>.png), by name. A font is pixel art: its characters, in a
// grid, are stamped on whole game pixels like sprites. The browser never draws text, so it
// never smooths or shifts it.
//
//   screen.text('Hello!', 8, 8, '#f4f4f4')                 // the game's font
//   screen.text(line, 8, 8, '#f4f4f4', { width: 120 })     // wrapped at 120 pixels
//   font().measure('Hello!')                               // { width, height }
//
// Text stands on its capitals: (x, y) is the top left of its first capital, wherever the
// font's cells put it. A cell has rows above the capitals for accents (É) and below them for
// descenders (g, p); those are drawn above y and below the measured height, as accents and
// descenders hang outside a line in print. So a box with even padding around `measure()`
// looks even, whatever the font, and nothing has to be guessed from its cells.
//
// A font is only its image, so that drawing it is all there is to making one:
// - Every font has the same characters, in the same cells: FONT_CHARACTERS, FONT_COLUMNS to
//   a row. The cell's size is the image's size divided by that grid; a line is a cell high.
// - A font for a language that needs others (Polish, Russian, Japanese) has them after those,
//   in more rows: fonts/<name>.json lists them, `{ "characters": "ąćę…" }`, in the order of
//   their cells. They are the font's, not the engine's: no font fits every language.
// - Ink is any pixel that is not transparent, whatever its color: text takes the color
//   it is written in.
// - A character is drawn from its first column of ink, and the next one starts one pixel
//   after its last: redraw a letter wider and the text makes room for it. There is no
//   width to set, and no other spacing (most pixel fonts are spaced this way).
// - A space is half a cell wide. An empty cell is a character the font does not have:
//   "?" is drawn instead.
// - The capitals (A to Z) are where text stands: their highest and lowest rows of ink. A font
//   without them stands on all its characters' ink.
//
// There is no font in the engine: a game that writes text brings its own, in fonts/.

/** Cells per row of a font's image. */
export const FONT_COLUMNS = 16

/**
 * The characters of a font, in the order of its cells: ASCII, Latin-1 (French accents
 * among them), then a few more that games write. New ones may only be added at the end, so
 * a character never changes cell.
 */
export const FONT_CHARACTERS = (() => {
  let out = ''
  for (let c = 0x20; c <= 0x7e; c++) out += String.fromCodePoint(c)
  for (let c = 0xa0; c <= 0xff; c++) out += String.fromCodePoint(c)
  return out + 'ŒœŸ€…‘’“”–—←↑→↓♥'
})()

/** Rows of cells in the image of a font without characters of its own. */
export const FONT_ROWS = Math.ceil([...FONT_CHARACTERS].length / FONT_COLUMNS)

/** Every character of a font, in the order of its cells: `own`, the ones only it has, come last. */
export function fontCharacters(own = ''): string[] {
  return [...FONT_CHARACTERS, ...own]
}

/** Rows of cells in the image of a font with these characters of its own. */
export function fontRows(own = ''): number {
  return Math.ceil(fontCharacters(own).length / FONT_COLUMNS)
}

const SPACES = new Set([' ', ' '])

/** A font as the editor hands it to the engine: its image, and which of its pixels are ink. */
export interface FontData {
  name: string
  /** The characters it has after FONT_CHARACTERS, in the order of their cells (none when left out). */
  characters?: string
  /** The image, the characters in their cells, on transparent pixels. */
  sheet: CanvasImageSource
  width: number
  height: number
  /** Is the pixel at (x, y) of the image ink? */
  ink: (x: number, y: number) => boolean
}

export interface TextOptions {
  /** The font to write with (the game's font by default). */
  font?: Font
  /** Wraps lines at this width, in pixels, between words (Chinese and Japanese, between characters). */
  width?: number
}

/** Where a character's ink is on the image, and how far the next character starts. */
interface Glyph {
  /** Its ink, on the image. */
  x: number
  y: number
  width: number
  /** How far the next character starts: the ink and one pixel. */
  advance: number
}

/**
 * The ink of each cell, in the order of `chars`: null for an empty cell. A pure function of
 * the pixels, so the editor and the engine agree on it.
 */
export function measureGlyphs(cellWidth: number, cellHeight: number, ink: (x: number, y: number) => boolean, chars: readonly string[] = fontCharacters()): (Glyph | null)[] {
  return chars.map((_, i) => {
    const ox = (i % FONT_COLUMNS) * cellWidth
    const oy = Math.floor(i / FONT_COLUMNS) * cellHeight
    let first = -1
    let last = -1
    for (let x = 0; x < cellWidth; x++) {
      for (let y = 0; y < cellHeight; y++) {
        if (!ink(ox + x, oy + y)) continue
        if (first < 0) first = x
        last = x
        break
      }
    }
    if (first < 0) return null
    return { x: ox + first, y: oy, width: last - first + 1, advance: last - first + 2 }
  })
}

const CAPITALS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/**
 * The rows of a cell the capitals' ink is on (every character's, for a font without
 * capitals; the whole cell for a font without ink): where text stands.
 */
export function capitalRows(cellWidth: number, cellHeight: number, ink: (x: number, y: number) => boolean, chars: readonly string[] = fontCharacters()): { top: number; height: number } {
  const span = (which: (ch: string) => boolean) => {
    let top = Infinity
    let bottom = -1
    chars.forEach((ch, i) => {
      if (!which(ch)) return
      const ox = (i % FONT_COLUMNS) * cellWidth
      const oy = Math.floor(i / FONT_COLUMNS) * cellHeight
      for (let y = 0; y < cellHeight; y++) {
        for (let x = 0; x < cellWidth; x++) {
          if (!ink(ox + x, oy + y)) continue
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
          break
        }
      }
    })
    return bottom < 0 ? null : { top, height: bottom - top + 1 }
  }
  return span((ch) => CAPITALS.includes(ch)) ?? span(() => true) ?? { top: 0, height: cellHeight }
}

/** Characters written with no space between words: a line may break on either side of one. */
const UNSPACED = /[\u2e80-\u2fdf\u3000-\u312f\u31a0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uff9f\u{20000}-\u{3ffff}]/u
/** What never starts a line there: closing marks, small kana. And what never ends one: opening marks. */
const NEVER_FIRST = new Set('、。，．・：；！？」』）】〕〉》］｝〜ー々ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ｡｣､･ｰ!),.:;?]}%’”…')
const NEVER_LAST = new Set('「『（【〔〈《［｛｢([{‘“')

/** A word, cut where a line may break inside it: around Chinese and Japanese characters only. */
function pieces(word: string): string[] {
  if (!UNSPACED.test(word)) return [word]
  const out: string[] = []
  let last = ''
  for (const ch of word) {
    const breaks = last !== '' && (UNSPACED.test(last) || UNSPACED.test(ch)) && !NEVER_FIRST.has(ch) && !NEVER_LAST.has(last)
    if (breaks || !out.length) out.push(ch)
    else out[out.length - 1] += ch
    last = ch
  }
  return out
}

/** Japanese's space, as wide as its characters: a cell. */
const WIDE_SPACE = '\u3000'

export class Font {
  readonly name: string
  /** How far a line is from the next, in pixels: a cell's height. */
  readonly lineHeight: number
  /** @internal The rows of a cell the capitals are on: from `top`, `capHeight` high (see the top of this file). */
  readonly top: number
  /** @internal */
  readonly capHeight: number
  /** @internal Size of a cell. */
  readonly cellWidth: number
  /** @internal */
  readonly cellHeight: number
  private readonly glyphs = new Map<string, Glyph>()
  private readonly spaceAdvance: number
  /** @internal Its characters, as drawn (a painter tints them in the text's color). */
  readonly sheet: CanvasImageSource

  /** @internal */
  constructor(data: FontData) {
    this.name = data.name
    this.sheet = data.sheet
    this.cellWidth = Math.max(1, Math.floor(data.width / FONT_COLUMNS))
    this.cellHeight = Math.max(1, Math.floor(data.height / fontRows(data.characters)))
    this.lineHeight = this.cellHeight
    this.spaceAdvance = Math.ceil(this.cellWidth / 2)
    const chars = fontCharacters(data.characters)
    const rows = capitalRows(this.cellWidth, this.cellHeight, data.ink, chars)
    this.top = rows.top
    this.capHeight = rows.height
    measureGlyphs(this.cellWidth, this.cellHeight, data.ink, chars).forEach((g, i) => {
      if (!g || SPACES.has(chars[i])) return
      this.glyphs.set(chars[i], g)
    })
  }

  /** Does the font have this character? */
  has(ch: string) {
    return SPACES.has(ch) || ch === WIDE_SPACE || this.glyphs.has(ch)
  }

  /** How far the next character starts after this one, in pixels. */
  advance(ch: string) {
    if (SPACES.has(ch)) return this.spaceAdvance
    if (ch === WIDE_SPACE) return this.cellWidth
    return this.glyph(ch)?.advance ?? 0
  }

  /**
   * The lines a text is written on: at its line breaks, and between words to fit `width`.
   * Chinese and Japanese have no spaces: they wrap between characters, a closing mark never
   * first on a line, an opening one never last.
   */
  lines(text: string, width = Infinity): string[] {
    const out: string[] = []
    for (const paragraph of text.split('\n')) {
      // Spaces that start a paragraph are kept (a menu's "  Start" under "> Quit"); spaces where
      // a line wraps are the break.
      const words = paragraph.split(' ')
      const indent = words.findIndex((w) => w !== '')
      if (indent > 0) words.splice(0, indent + 1, ' '.repeat(indent) + words[indent])
      let line = ''
      for (const word of words) {
        let space = line === '' ? '' : ' '
        for (const piece of width === Infinity ? [word] : pieces(word)) {
          const tried = line + space + piece
          if (line !== '' && this.lineWidth(tried) > width) {
            out.push(line)
            line = piece
          } else line = tried
          space = ''
        }
      }
      out.push(line)
    }
    return out
  }

  /** Width of one line, in pixels. */
  lineWidth(line: string) {
    let w = 0
    for (const ch of line) w += this.advance(ch)
    return w
  }

  /**
   * Size of a text as written, wrapped at `width` if given: from the top of its first line's
   * capitals to the foot of its last line's. Accents rise above it, descenders (g, p) hang
   * below it, as `screen.text` writes it.
   */
  measure(text: string, width?: number) {
    const lines = this.lines(text, width)
    return { width: Math.max(0, ...lines.map((l) => this.lineWidth(l))), height: (lines.length - 1) * this.lineHeight + this.capHeight }
  }

  /** @internal The ink of a character (or of "?" for one the font lacks), null for none. */
  glyph(ch: string): Glyph | null {
    if (SPACES.has(ch) || ch === WIDE_SPACE) return null
    return this.glyphs.get(ch) ?? this.glyphs.get('?') ?? null
  }
}

let loaded = new Map<string, Font>()

/**
 * The font named `name` (fonts/<name>.png). Without a name, the game's font: the only one
 * in fonts/ (with several, name the one you want).
 */
export function font(name?: string): Font {
  if (name !== undefined) {
    const f = loaded.get(name)
    if (!f) throw new Error(`No font named "${name}" in fonts/ (there are: ${[...loaded.keys()].join(', ') || 'none'}).`)
    return f
  }
  if (loaded.size === 1) return loaded.values().next().value!
  if (loaded.size === 0) {
    throw new Error('No font in fonts/: make or import one in the editor (New, on the Pixels page) to write text.')
  }
  throw new Error(`There are several fonts in fonts/ (${[...loaded.keys()].join(', ')}): name the one to use, with font("…").`)
}

/** Called by `loadGame`, before the game's code runs. */
export function setFonts(list: FontData[]) {
  loaded = new Map(list.map((d) => [d.name, new Font(d)]))
}
