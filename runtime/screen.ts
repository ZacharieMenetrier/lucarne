// The game's screen. Games draw in game pixels: the world they show is `screen.width` ×
// `screen.height` of them, the same on every display. The canvas itself has the display's
// own pixels: each game pixel is a square of `scale` × `scale` of them, `scale` being the
// largest whole number that fits (the runner picks it, never the game).
//
// Positions are rounded to the display's pixels, not to game pixels: whole numbers put
// actors on the game's pixel grid, fractions move them smoothly between its pixels. The
// art itself is never resampled: a sprite's pixels are always whole squares.
//
// Drawing is recorded, then painted. The game's `draw()` and `ui()` run once per update, and
// what they draw is kept as a list of calls (`Call`), each sprite at its frame:
// the world's picture of that update (see pictures.ts). Each displayed frame paints the last
// pictures, between the last two updates. A guest online paints the same calls, sent by the
// game's host, from its own copy of the sprites.
//
// The screen is drawn on only while the world is recorded: in the game service's `draw` (the
// ground, through the camera), in an actor's `draw` (around the actor: (0, 0) is where it is)
// and in the game service's `ui` (on the screen itself, over everything).

import { Font, font as gameFont, type TextOptions } from './fonts'
import { darkCss, darkOf, gameHasShade, splitOf } from './shade'
import { MIRRORED, turnedAround, type Turn } from './maps'
import { Sprite } from './sprites'

import type { Player } from './players'

/** One drawing call, as recorded: what a guest is sent, and what the screen paints. */
export type Call =
  | { op: 'clear'; color: string }
  | { op: 'rect'; x: number; y: number; w: number; h: number; color: string }
  | { op: 'sprite'; sprite: Sprite; frame: number; x: number; y: number; flip: boolean }
  | { op: 'panel'; sprite: Sprite; frame: number; x: number; y: number; w: number; h: number }
  | { op: 'text'; text: string; x: number; y: number; color: string; font: Font; width?: number }

/** Where the calls go now, or null outside recording (the screen cannot be used then). */
let calls: Call[] | null = null
/** Whom the screen is drawn for now (`screen.viewer`), and whether the code read it. */
let viewing: unknown = null
let viewerRead = false
/** How far from (0, 0) what is recorded reaches, in game pixels (see `reachOf`). */
let reached = 0
/** The sprites' frames drawn while the editor watches (see `spriteFramesOf`), else null. */
let frames: SpriteFrame[] | null = null

/** A sprite's whole frame as drawn, transparent margins included, in game pixels. */
export interface SpriteFrame {
  x: number
  y: number
  width: number
  height: number
}

function record(): Call[] {
  if (!calls) throw new Error("The screen can only be drawn on in an actor's draw(), or the game service's draw() and ui().")
  return calls
}

/** Notes how far from (0, 0) a rectangle in game pixels reaches. */
function reach(x: number, y: number, w: number, h: number) {
  const far = Math.max(Math.abs(x), Math.abs(x + w), Math.abs(y), Math.abs(y + h))
  if (far > reached) reached = far
}

/**
 * Records what `draw` draws into `into`, for `viewer` (`screen.viewer`). Returns whether the
 * code read `screen.viewer`: then what it drew is for that viewer alone.
 */
export function recordCalls(into: Call[], viewer: unknown, draw: () => void): boolean {
  const before = { calls, viewing, viewerRead }
  calls = into
  viewing = viewer
  viewerRead = false
  try {
    draw()
    return viewerRead
  } finally {
    ;({ calls, viewing, viewerRead } = before)
  }
}

export const screen = {
  /** Width of the screen, in game pixels. */
  width: 0,
  /** Height of the screen, in game pixels. */
  height: 0,

  /**
   * The player this is drawn for, in `draw()` and `ui()`: each player sees their own screen
   * (their camera, their UI). An actor's `draw()` that reads it is drawn once per player, so
   * it may draw something for one player only (a marker over your own hero). Anywhere else it
   * throws: what the game does never depends on who looks.
   */
  get viewer(): Player {
    if (!calls) throw new Error('screen.viewer is read in draw() and ui(): the game itself is the same for every player.')
    viewerRead = true
    return viewing as Player
  },

  /** Fills the whole screen with a color ("#1a1c2c"). */
  clear(color: string) {
    record().push({ op: 'clear', color })
  },

  /** Fills a rectangle. */
  rect(x: number, y: number, width: number, height: number, color: string) {
    const c = record()
    reach(x, y, width, height)
    c.push({ op: 'rect', x, y, w: width, h: height, color })
  },

  /**
   * Draws a sprite: its frame, its origin pixel where it is placed (`sprite('chest').at(0, -4)`),
   * around the actor drawing it in its `draw()`, on the world in the ground's, on the screen in
   * `ui()`. An animation's is `anim.sprite`, the frame it shows where it is.
   */
  sprite(s: Sprite) {
    const c = record()
    if (!(s instanceof Sprite)) throw new Error(`screen.sprite() takes a sprite: screen.sprite(sprite('hero')), or an animation's, screen.sprite(this.body.sprite).`)
    // Mirrored, the origin pixel stays under (x, y): it moves to the other side of the frame.
    const ox = s.flipX ? s.width - 1 - s.origin.x : s.origin.x
    frames?.push({ x: s.x - ox, y: s.y - s.origin.y, width: s.width, height: s.height })
    reach(s.x - ox, s.y - s.origin.y, s.width, s.height)
    c.push({ op: 'sprite', sprite: s, frame: s.frame, x: s.x, y: s.y, flip: s.flipX })
  },

  /**
   * Draws a sprite's frame as a box of any size, its top left on (x, y): its middle row and
   * middle column stretch, its edges and corners stay as drawn. A window frame is drawn once
   * and fits any text.
   */
  panel(s: Sprite, x: number, y: number, width: number, height: number) {
    const c = record()
    reach(x, y, width, height)
    c.push({ op: 'panel', sprite: s, frame: s.frame, x, y, w: width, h: height })
  },

  /**
   * Writes text with the top of its capitals on y, its first character at x, in the game's
   * font (see fonts.ts): accents rise above y, descenders (g, p) hang below. Lines break at
   * "\n", and between words to fit `options.width`, `font().lineHeight` apart.
   */
  text(text: string, x: number, y: number, color: string, options: TextOptions = {}) {
    const c = record()
    const f = options.font ?? gameFont()
    const size = f.measure(text, options.width)
    // Whole cells: what rises above the capitals and hangs below them is drawn too.
    reach(x, y - f.top, size.width, size.height - f.capHeight + f.cellHeight)
    c.push(options.width === undefined ? { op: 'text', text, x, y, color, font: f } : { op: 'text', text, x, y, color, font: f, width: options.width })
  },
}

/**
 * Runs `draw` and returns how far from (0, 0) what it recorded reaches, in game pixels: how
 * far an actor reaches from its feet (see pictures.ts).
 */
export function reachOf(draw: () => void): number {
  reached = 0
  draw()
  return reached
}

// --- Painting ---------------------------------------------------------------------

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** The screen's canvas. */
let ctx: CanvasRenderingContext2D | null = null
/** Display pixels per game pixel. */
let pixelScale = 1
/** The canvas's size, in display pixels: what falls outside it is not handed to the canvas. */
let canvasWidth = 0
let canvasHeight = 0
/** Where (0, 0) is, in display pixels: set for each actor painted. */
let originX = 0
let originY = 0
/** What is being painted, or null outside painting. */
let phase: 'world' | 'ui' | null = null
/** The text written on the frame being painted: what `lucarne.ui()` reports. */
let written: { text: string; x: number; y: number }[] = []
let lastWritten: { text: string; x: number; y: number }[] = []

/** Paints recorded calls, around the origin (see `setOrigin`). */
export function paintCalls(list: readonly Call[]) {
  for (const c of list) {
    switch (c.op) {
      case 'clear':
        if (ctx) fill(c.color, 0, 0, screen.width * pixelScale, screen.height * pixelScale)
        break
      case 'rect': {
        if (!ctx) break
        const left = px(c.x, originX)
        const top = px(c.y, originY)
        const w = px(c.x + c.w, originX) - left
        const h = px(c.y + c.h, originY) - top
        if (!outside(left, top, w, h)) fill(c.color, left, top, w, h)
        break
      }
      case 'sprite':
        if (ctx) paintSprite(c.sprite, c.frame, c.x, c.y, c.flip)
        break
      case 'panel':
        if (ctx) paintPanel(c.sprite, c.frame, c.x, c.y, c.w, c.h)
        break
      case 'text':
        written.push({ text: c.text, x: c.x, y: c.y })
        if (ctx) paintText(c.text, c.x, c.y, c.color, c.font, c.width)
        break
    }
  }
}

function paintSprite(s: Sprite, frame: number, x: number, y: number, flipX: boolean) {
  const { width: w, height: h } = s
  const ox = flipX ? w - 1 - s.origin.x : s.origin.x
  const left = px(x, originX) - ox * pixelScale
  const top = px(y, originY) - s.origin.y * pixelScale
  if (outside(left, top, w * pixelScale, h * pixelScale)) return
  paint(s.art.sheet, frame * w, 0, w, h, left, top, w * pixelScale, h * pixelScale, flipX ? MIRRORED : 0)
}

function paintPanel(s: Sprite, frame: number, x: number, y: number, width: number, height: number) {
  if (outside(px(x, originX), px(y, originY), width * pixelScale, height * pixelScale)) return
  const sx = frame * s.width
  // The middle pixel stretches; what is before and after it stays.
  const cx = Math.floor(s.width / 2)
  const cy = Math.floor(s.height / 2)
  const xs = [0, cx, cx + 1, s.width]
  const ys = [0, cy, cy + 1, s.height]
  const right = s.width - cx - 1
  const bottom = s.height - cy - 1
  const dx = [x, x + cx, x + width - right, x + width]
  const dy = [y, y + cy, y + height - bottom, y + height]
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const left = px(dx[col], originX)
      const top = px(dy[row], originY)
      const w = px(dx[col + 1], originX) - left
      const h = px(dy[row + 1], originY) - top
      if (w <= 0 || h <= 0 || xs[col + 1] === xs[col] || ys[row + 1] === ys[row]) continue
      paint(s.art.sheet, sx + xs[col], ys[row], xs[col + 1] - xs[col], ys[row + 1] - ys[row], left, top, w, h)
    }
  }
}

function paintText(text: string, x: number, y: number, color: string, f: Font, width?: number) {
  const h = f.cellHeight
  let line = 0
  for (const content of f.lines(text, width)) {
    let cx = x
    const top = px(y - f.top + line * f.lineHeight, originY)
    for (const ch of content) {
      // A space is blank: nothing to stamp.
      const g = f.glyph(ch)
      const left = px(cx, originX)
      if (g && !outside(left, top, g.width * pixelScale, h * pixelScale)) paint(f.tinted(color, g), g.x, g.y, g.width, h, left, top, g.width * pixelScale, h * pixelScale)
      cx += f.advance(ch)
    }
    line++
  }
}

/** Is a rectangle of display pixels off the canvas? */
function outside(left: number, top: number, width: number, height: number) {
  return left >= canvasWidth || top >= canvasHeight || left + width <= 0 || top + height <= 0
}

/** A position in game pixels, in display pixels, from an origin in display pixels. */
function px(v: number, origin: number) {
  return origin + Math.round(v * pixelScale)
}

/**
 * Draws a sprite with its origin pixel on (x, y), turned around that pixel (see `turnedAround`
 * in maps.ts), playing its animation: a sprite placed on a map.
 */
export function drawPlacedSprite(s: Sprite, x: number, y: number, turn: Turn, ms: number) {
  const a = s.art
  if (!ctx) return
  const f = turnedAround({ x: -s.origin.x, y: -s.origin.y, width: s.width, height: s.height }, turn)
  const left = px(x, originX) + f.x * pixelScale
  const top = px(y, originY) + f.y * pixelScale
  const w = f.width * pixelScale
  const h = f.height * pixelScale
  if (outside(left, top, w, h)) return
  // `drawTurned` turns the picture inside the rectangle it is given, around its middle: the
  // picture's own size, centered where the turned frame goes.
  const dw = s.width * pixelScale
  const dh = s.height * pixelScale
  paint(a.sheet, a.frameAt(ms) * s.width, 0, s.width, s.height, left + (w - dw) / 2, top + (h - dh) / 2, dw, dh, turn)
}

/**
 * Draws a square of `size` pixels of `sheet`, taken at (sx, sy), with its top left on (x, y)
 * in game pixels, turned (see `Turn` in maps.ts): a map's tile. Whole positions land on
 * whole display pixels, so tiles side by side never leave a seam.
 */
export function drawTile(sheet: CanvasImageSource, sx: number, sy: number, size: number, x: number, y: number, turn: Turn = 0) {
  if (!ctx) return
  paint(sheet, sx, sy, size, size, px(x, originX), px(y, originY), size * pixelScale, size * pixelScale, turn)
}

/**
 * Draws a part of a tile, `w` × `h` pixels of `sheet` taken at (sx, sy), with its top left on
 * (x, y) in game pixels: a Dual grid piece cut at a map's edge (see maps.ts).
 */
export function drawTilePart(sheet: CanvasImageSource, sx: number, sy: number, w: number, h: number, x: number, y: number) {
  if (!ctx) return
  const left = px(x, originX)
  const top = px(y, originY)
  paint(sheet, sx, sy, w, h, left, top, px(x + w, originX) - left, px(y + h, originY) - top)
}

// --- Shadows (see shade.ts) ---------------------------------------------------

/** Shadows are cast on the frame being drawn: the game has shade, and the world draws. */
let shadows = false
/** The ground or a layer's tiles are being drawn: what is painted now darkens under a shadow.
 * Otherwise actors are: they never do. */
let onGround = false
/** Something cast a shadow on the layer being drawn. */
let shaded = false
/** The world as painted on this frame: a picture's part and where it went, or a fill, and
 * whether it stays lit under a shadow (an actor's, a placed sprite's). */
interface Painted {
  image: CanvasImageSource | null
  color: string
  sx: number
  sy: number
  sw: number
  sh: number
  dx: number
  dy: number
  dw: number
  dh: number
  turn: Turn
  lit: boolean
}
/** Kept from frame to frame: only the first `paintedCount` are this frame's. */
const painted: Painted[] = []
let paintedCount = 0

/** Canvases the size of the screen's: the shade of the layer being drawn, the world darker. */
let layers: { mask: OffscreenCanvasRenderingContext2D; dark: OffscreenCanvasRenderingContext2D } | null = null

function layersOf() {
  if (!layers) {
    const make = () => {
      const c = new OffscreenCanvas(canvasWidth, canvasHeight).getContext('2d')!
      c.imageSmoothingEnabled = false
      return c
    }
    layers = { mask: make(), dark: make() }
  }
  return layers
}

/**
 * Draws a part of a picture, in display pixels, on the screen. While shadows are cast, its
 * shade goes on the mask instead, and what is painted is noted, to paint it again darker.
 */
function paint(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, turn: Turn = 0) {
  if (shadows && phase === 'world') {
    const split = splitOf(image)
    if (split) {
      image = split.ink
      drawTurned(layersOf().mask, split.shade, sx, sy, sw, sh, dx, dy, dw, dh, turn)
      shaded = true
    }
    note(image, '', sx, sy, sw, sh, dx, dy, dw, dh, turn)
  }
  drawTurned(ctx!, image, sx, sy, sw, sh, dx, dy, dw, dh, turn)
}

/** Fills a rectangle, in display pixels, on the screen (and notes it, while shadows are cast). */
function fill(color: string, x: number, y: number, w: number, h: number) {
  if (shadows && phase === 'world') note(null, color, 0, 0, 0, 0, x, y, w, h, 0)
  ctx!.fillStyle = color
  ctx!.fillRect(x, y, w, h)
}

/** Cosine and sine of each quarter turn: exact, so turned pixels stay whole squares. */
const COS = [1, 0, -1, 0]
const SIN = [0, 1, 0, -1]

/**
 * Draws a part of a picture on a canvas, turned (see `Turn` in maps.ts) inside the rectangle
 * it goes to: a sprite is only ever mirrored, a tile also turned (it is square, so it stays in
 * its cell). The editor draws maps with it too.
 */
export function drawTurned(c: Context, image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, turn: Turn) {
  if (!turn) {
    c.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)
    return
  }
  // Around the rectangle's middle: mirrored first (x' = -x), then turned clockwise.
  const q = turn & 3
  const m = turn & MIRRORED ? -1 : 1
  c.save()
  c.transform(m * COS[q], m * SIN[q], -SIN[q], COS[q], dx + dw / 2, dy + dh / 2)
  c.drawImage(image, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh)
  c.restore()
}

function note(image: CanvasImageSource | null, color: string, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, turn: Turn) {
  const p = (painted[paintedCount++] ??= { image, color, sx, sy, sw, sh, dx, dy, dw, dh, turn, lit: false })
  p.image = image
  p.color = color
  p.sx = sx
  p.sy = sy
  p.sw = sw
  p.sh = sh
  p.dx = dx
  p.dy = dy
  p.dw = dw
  p.dh = dh
  p.turn = turn
  p.lit = !onGround
}

/** Called by the world before each layer's tiles (see layers.ts): they darken under a shadow. */
export function beginLayer() {
  onGround = true
}

/** Called by the world once a layer's tiles are drawn: its actors and placed sprites come, which never darken. */
export function beginLayerActors() {
  onGround = false
}

/**
 * Called by the world when a layer is drawn: the shadows cast on it fall. What is drawn so far
 * is painted again where its shade is, the ground and the tiles with darker pictures, the
 * actors as they are, so a shadow darkens the tiles of its layer and the layers under it, and
 * never an actor. The layers above, drawn after, cover it. Two shadows that overlap make one.
 */
export function endLayer() {
  if (!shadows || !shaded || !ctx) return
  shaded = false
  const { mask, dark } = layersOf()
  dark.clearRect(0, 0, canvasWidth, canvasHeight)
  for (let i = 0; i < paintedCount; i++) {
    const p = painted[i]
    if (p.image) drawTurned(dark, p.lit ? p.image : darkOf(p.image), p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh, p.turn)
    else {
      dark.fillStyle = p.lit ? p.color : darkCss(p.color)
      dark.fillRect(p.dx, p.dy, p.dw, p.dh)
    }
  }
  dark.globalCompositeOperation = 'destination-in'
  dark.drawImage(mask.canvas, 0, 0)
  dark.globalCompositeOperation = 'source-over'
  ctx.drawImage(dark.canvas, 0, 0)
  mask.clearRect(0, 0, canvasWidth, canvasHeight)
}

function stopShadows() {
  shadows = onGround = shaded = false
  // The pictures stay referenced by nothing once the frame is drawn.
  for (let i = 0; i < paintedCount; i++) painted[i].image = null
  paintedCount = 0
}

/** Called by the world: drawing starts, of the world (clearing the frame first) or of the UI. */
export function beginDraw(what: 'world' | 'ui') {
  if (what === 'world') {
    written = []
    if (ctx) ctx.clearRect(0, 0, screen.width * pixelScale, screen.height * pixelScale)
  } else {
    endLayer()
    stopShadows()
  }
  phase = what
}

/**
 * Called by the world when it draws a frame (not by the editor's picture of one actor, which
 * shows its shade as saved): the ground comes first, then each layer (`beginLayer`,
 * `beginLayerActors`, `endLayer`), then the UI. When the game has shade, shadows are cast from
 * here on.
 */
export function beginGround() {
  shadows = ctx !== null && gameHasShade()
  if (!shadows) return
  onGround = true
  layersOf().mask.clearRect(0, 0, canvasWidth, canvasHeight)
}

export function endDraw() {
  if (shadows) stopShadows()
  phase = null
  originX = 0
  originY = 0
  lastWritten = written
}

/** Where (0, 0) is, in display pixels. */
export function setOrigin(x: number, y: number) {
  originX = x
  originY = y
}

/**
 * Runs `draw` and returns the frames of the sprites it drew, where (0, 0) is: the editor
 * snaps an actor to the grid by the frame of its sprite (see editor/src/world/actortypes.ts).
 */
export function spriteFramesOf(draw: () => void): SpriteFrame[] {
  frames = []
  try {
    draw()
    return frames
  } finally {
    frames = null
  }
}

/** Display pixels per game pixel. */
export function screenScale() {
  return pixelScale
}

/** The text written on the last frame, in screen order. */
export function writtenText(): readonly { text: string; x: number; y: number }[] {
  return lastWritten
}

/** Called by `loadGame`: the game's resolution, in game pixels, before its code runs. */
export function setScreenSize({ width, height }: { width: number; height: number }) {
  screen.width = width
  screen.height = height
}

/**
 * Points the screen at a canvas to draw on (or at nothing), `scale` display pixels per game
 * pixel: the runner's canvas, a whole multiple of the game, or a picture at 1 (the editor's).
 * Called again whenever the canvas is resized: resizing resets its drawing settings.
 */
export function attachScreen(canvas: HTMLCanvasElement | OffscreenCanvas | null, scale = 1) {
  ctx = (canvas?.getContext('2d') as CanvasRenderingContext2D | null | undefined) ?? null
  if (ctx) ctx.imageSmoothingEnabled = false
  pixelScale = scale
  if (canvasWidth !== (canvas?.width ?? 0) || canvasHeight !== (canvas?.height ?? 0)) layers = null
  canvasWidth = canvas?.width ?? 0
  canvasHeight = canvas?.height ?? 0
}
