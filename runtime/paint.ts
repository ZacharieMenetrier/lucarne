// Painting, before any painter: what is drawn becomes quads, rectangles of a target's pixels,
// each through a shader (the sprite's, a fill's, a text's). A painter puts quads on a surface:
// WebGL2 for the game's screen (gpu/webgl.ts), a 2D canvas for the editor's own pictures of
// actors (canvas.ts), a list in the tests. One expansion for all of them, so they place every
// pixel alike.
//
// Positions are rounded to the target's pixels, not to game pixels: on a display target
// (`density` display pixels per game pixel) whole numbers put things on the game's grid,
// fractions move them smoothly between its pixels. The art itself is never resampled: a
// sprite's pixels are always whole squares of `density` pixels. Each rounding is `px`, from an
// origin in the target's pixels (`setOrigin`): where (0, 0) of what is expanded lands.

import { MIRRORED, turnedAround, type Turn } from './tilecodes'
import type { Call, Paint } from './screen'
import type { Shader } from './shader'
import type { Rgba } from './colors'
import type { Sprite } from './sprites'
import { shadowsOf } from './palette'

/** One rectangle of a target's pixels, through a shader. */
export interface Quad {
  /** The shader it is drawn through: the call's, else the base one, 'sprite', 'fill' or 'text' (see runtime/shaders/). */
  shader: string
  /** The call's shader with its values, null for a base one (`color` is then a fill's or a text's). */
  look: Shader | null
  /** The art it shows (a sprite's, a tileset's, a font's sheet), null for a fill. */
  sheet: CanvasImageSource | null
  /** The part of the sheet shown, in its pixels (a sprite's frame, a tile, a glyph); for a fill, its size in game pixels. */
  sx: number
  sy: number
  sw: number
  sh: number
  /**
   * Its size in game pixels: the shader's `size`, `at` going from (0, 0) to it across the quad.
   * The art's own size but for a panel, whose frame is stretched over it: its middle row and
   * column fill what the edges leave.
   */
  w: number
  h: number
  /** Where it goes, in the target's pixels, before it is turned (within that rectangle). */
  dx: number
  dy: number
  dw: number
  dh: number
  /** Mirrored and turned, as tiles are (see `Turn` in tilecodes.ts): around the middle of where it goes. */
  turn: Turn
  /** A base fill's or text's color, as the game wrote it ('' otherwise). */
  color: string
}

/** How what is drawn combines with what is there: over it, added to it, or multiplying it. */
export type Blend = 'normal' | 'add' | 'multiply'

/** Which pixels drawing keeps: all, the opaque ones only, or the see-through ones only (an alpha test). */
export type Keep = 'all' | 'opaque' | 'see-through'

/** A texture a painter draws into, or its screen: its size in its own pixels. */
export interface Surface {
  readonly width: number
  readonly height: number
}

/** Another surface a pass reads, by the name its shader gives it. */
export interface PassInput {
  name: string
  from: Surface
  /** Its pixels per game pixel, and its size in game pixels. */
  density: number
  width: number
  height: number
}

/** What puts quads on surfaces: the game's screen (WebGL2), a 2D canvas, a test's list. */
export interface Painter {
  /** The screen, `width` × `height` of its pixels. */
  readonly screen: Surface
  /** Starts a frame at `time` (seconds of the game's clock): false when nothing can be painted now. */
  begin(time: number): boolean
  /** A texture of that many pixels for this frame, transparent. */
  target(width: number, height: number): Surface
  /** Fills a whole surface with a color (transparent: empties it). */
  clear(into: Surface, color: Rgba): void
  /** Draws the first `count` quads of a list. */
  quads(into: Surface, list: readonly Quad[], count: number, blend: Blend, keep: Keep): void
  /** Runs a shader over a whole surface, `width` × `height` game pixels, with the values of `look` (null: its defaults), reading `inputs`. */
  pass(into: Surface, shader: string, look: Shader | null, width: number, height: number, inputs: readonly PassInput[]): void
  /** The pixels of a surface, straight RGBA, rows from the top. */
  read(from: Surface): Uint8ClampedArray<ArrayBuffer>
  /** The frame is done. */
  end(): void
}

/** Quads made for one `draw`, kept from frame to frame so painting allocates nothing once warm. */
export class Quads {
  readonly list: Quad[] = []
  count = 0

  add(shader: string, look: Shader | null, sheet: CanvasImageSource | null, sx: number, sy: number, sw: number, sh: number, w: number, h: number, dx: number, dy: number, dw: number, dh: number, turn: Turn, color: string) {
    let q = this.list[this.count]
    if (!q) q = this.list[this.count] = { shader, look, sheet, sx, sy, sw, sh, w, h, dx, dy, dw, dh, turn, color }
    else {
      q.shader = shader
      q.look = look
      q.sheet = sheet
      q.sx = sx
      q.sy = sy
      q.sw = sw
      q.sh = sh
      q.w = w
      q.h = h
      q.dx = dx
      q.dy = dy
      q.dw = dw
      q.dh = dh
      q.turn = turn
      q.color = color
    }
    this.count++
  }
}

// --- The art ------------------------------------------------------------------------

/** A shader of the game, as saved (shaders/<name>.glsl). */
export interface ShaderData {
  name: string
  source: string
  /** Its file, for its mistakes: shaders/<name>.glsl when left out. */
  file?: string
}

/** What a game draws with besides its sprites: its shaders, and its palette for theirs. */
export interface DrawingData {
  shaders?: readonly ShaderData[]
  /** The palette's colors ("#1a1c2c", "#00000080"). */
  palette?: readonly string[]
  /** Each color's shadow, as chosen (see palette.ts: every color gets one). */
  shadows?: Readonly<Record<string, string>>
}

/** Counts the games loaded: a painter that keeps the art (the atlas, the programs) lets an older game's go. */
let art = 0
let shaders = new Map<string, string>()
let palette: { colors: string[]; shadows: Record<string, string> } = { colors: [], shadows: {} }

/** The art of the game loaded now: changes with each `loadGame`. */
export function artGeneration() {
  return art
}

/** Called by `loadGame`: new sprites, tilesets and fonts, and the game's shaders and palette. */
export function newArt(data: DrawingData = {}) {
  art++
  shaders = new Map((data.shaders ?? []).map((s) => [s.name, s.source]))
  const colors = (data.palette ?? []).map((c) => c.toLowerCase()).filter((c) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(c))
  palette = { colors, shadows: shadowsOf(colors, data.shadows) }
}

/** The game's shaders, by name: their files as saved. */
export function gameShaders(): ReadonlyMap<string, string> {
  return shaders
}

/** The game's palette, each color with its shadow, for the prelude's palette blocks. */
export function gamePalette(): { readonly colors: readonly string[]; readonly shadows: Readonly<Record<string, string>> } {
  return palette
}

// --- Expanding ----------------------------------------------------------------------
//
// One expansion at a time, into `out`: the module keeps where it is, as a painter keeps a pen.

let out: Quads | null = null
/** Target pixels per game pixel. */
let density = 1
/** The target's size, in its pixels: what falls outside it is not handed to the painter. */
let clipWidth = 0
let clipHeight = 0
/** Where (0, 0) is, in the target's pixels. */
let originX = 0
let originY = 0

/** Expands what follows into `into`, for a target of `width` × `height` pixels at `d` pixels per game pixel. */
export function expandInto(into: Quads | null, d: number, width: number, height: number) {
  out = into
  density = d
  clipWidth = width
  clipHeight = height
  originX = 0
  originY = 0
}

/** Where (0, 0) is, in the target's pixels. */
export function setOrigin(x: number, y: number) {
  originX = x
  originY = y
}

/** The shader a fill or a text is drawn through, by name: the call's, or the base one with its color. */
function shaderOf(p: Paint, base: string): string {
  return typeof p === 'string' ? base : String(p.name)
}

/** Expands recorded calls, around the origin. */
export function expandCalls(list: readonly Call[]) {
  if (!out) return
  for (const c of list) {
    switch (c.op) {
      case 'clear': {
        const w = clipWidth / density
        const h = clipHeight / density
        out.add(shaderOf(c.color, 'fill'), typeof c.color === 'string' ? null : c.color, null, 0, 0, w, h, w, h, 0, 0, clipWidth, clipHeight, 0, typeof c.color === 'string' ? c.color : '')
        break
      }
      case 'rect': {
        const left = px(c.x, originX)
        const top = px(c.y, originY)
        const w = px(c.x + c.w, originX) - left
        const h = px(c.y + c.h, originY) - top
        if (!outside(left, top, w, h)) out.add(shaderOf(c.color, 'fill'), typeof c.color === 'string' ? null : c.color, null, 0, 0, c.w, c.h, c.w, c.h, left, top, w, h, 0, typeof c.color === 'string' ? c.color : '')
        break
      }
      case 'sprite':
        expandSprite(c.sprite, c.frame, c.x, c.y, c.flip, c.shader ?? null)
        break
      case 'panel':
        expandPanel(c.sprite, c.frame, c.x, c.y, c.w, c.h, c.shader ?? null)
        break
      case 'set':
        // Values for render.ts (screen.set): nothing to draw.
        break
      case 'text': {
        const f = c.font
        const h = f.cellHeight
        const shader = shaderOf(c.color, 'text')
        const look = typeof c.color === 'string' ? null : c.color
        const color = typeof c.color === 'string' ? c.color : ''
        let line = 0
        for (const content of f.lines(c.text, c.width)) {
          let cx = c.x
          const top = px(c.y - f.top + line * f.lineHeight, originY)
          for (const ch of content) {
            // A space is blank: nothing to stamp.
            const g = f.glyph(ch)
            const left = px(cx, originX)
            if (g && !outside(left, top, g.width * density, h * density)) out.add(shader, look, f.sheet, g.x, g.y, g.width, h, g.width, h, left, top, g.width * density, h * density, 0, color)
            cx += f.advance(ch)
          }
          line++
        }
        break
      }
    }
  }
}

function expandSprite(s: Sprite, frame: number, x: number, y: number, flipX: boolean, look: Shader | null) {
  const { width: w, height: h } = s
  const ox = flipX ? w - 1 - s.origin.x : s.origin.x
  const left = px(x, originX) - ox * density
  const top = px(y, originY) - s.origin.y * density
  if (outside(left, top, w * density, h * density)) return
  out!.add(look ? String(look.name) : 'sprite', look, s.art.sheet, frame * w, 0, w, h, w, h, left, top, w * density, h * density, flipX ? MIRRORED : 0, '')
}

/**
 * A panel is one quad, its frame stretched over the box: each painter stretches its middle row
 * and column (the WebGL2 painter in the prelude's `picture`, so a shader's `at` runs over the
 * box; the 2D painter in pieces).
 */
function expandPanel(s: Sprite, frame: number, x: number, y: number, width: number, height: number, look: Shader | null) {
  const left = px(x, originX)
  const top = px(y, originY)
  const w = px(x + width, originX) - left
  const h = px(y + height, originY) - top
  if (w <= 0 || h <= 0 || outside(left, top, w, h)) return
  out!.add(look ? String(look.name) : 'sprite', look, s.art.sheet, frame * s.width, 0, s.width, s.height, width, height, left, top, w, h, 0, '')
}

/**
 * Expands a sprite with its origin pixel on the origin, turned around that pixel (see
 * `turnedAround` in tilecodes.ts), playing its animation: a sprite placed on a map.
 */
export function expandPlaced(s: Sprite, turn: Turn, ms: number) {
  if (!out) return
  const f = turnedAround({ x: -s.origin.x, y: -s.origin.y, width: s.width, height: s.height }, turn)
  const left = originX + f.x * density
  const top = originY + f.y * density
  const w = f.width * density
  const h = f.height * density
  if (outside(left, top, w, h)) return
  // Turned inside the rectangle it is given, around its middle: the picture's own size,
  // centered where the turned frame goes.
  const dw = s.width * density
  const dh = s.height * density
  out.add('sprite', null, s.art.sheet, s.art.frameAt(ms) * s.width, 0, s.width, s.height, s.width, s.height, left + (w - dw) / 2, top + (h - dh) / 2, dw, dh, turn, '')
}

/**
 * Expands a square of `size` pixels of `sheet`, taken at (sx, sy), with its top left on (x, y)
 * in game pixels, turned (see `Turn` in tilecodes.ts): a map's tile. Whole positions land on
 * whole pixels, so tiles side by side never leave a seam.
 */
export function drawTile(sheet: CanvasImageSource, sx: number, sy: number, size: number, x: number, y: number, turn: Turn = 0) {
  if (!out) return
  out.add('sprite', null, sheet, sx, sy, size, size, size, size, px(x, originX), px(y, originY), size * density, size * density, turn, '')
}

/**
 * Expands a part of a tile, `w` × `h` pixels of `sheet` taken at (sx, sy), with its top left on
 * (x, y) in game pixels: a Dual grid piece cut at a map's edge (see maps.ts).
 */
export function drawTilePart(sheet: CanvasImageSource, sx: number, sy: number, w: number, h: number, x: number, y: number) {
  if (!out) return
  const left = px(x, originX)
  const top = px(y, originY)
  const dw = px(x + w, originX) - left
  const dh = px(y + h, originY) - top
  out.add('sprite', null, sheet, sx, sy, w, h, w, h, left, top, dw, dh, 0, '')
}

/** Is a rectangle of the target's pixels off it? */
function outside(left: number, top: number, width: number, height: number) {
  return left >= clipWidth || top >= clipHeight || left + width <= 0 || top + height <= 0
}

/** A position in game pixels, in the target's pixels, from an origin in its pixels. */
function px(v: number, origin: number) {
  return origin + Math.round(v * density)
}
