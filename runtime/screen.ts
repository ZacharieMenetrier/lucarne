// The game's screen. Games draw in game pixels: the world they show is `screen.width` ×
// `screen.height` of them, the same on every display. The canvas itself has the display's
// own pixels: each game pixel is a square of `scale` × `scale` of them, `scale` being the
// largest whole number that fits (the runner picks it, never the game).
//
// Positions are rounded to the display's pixels, not to game pixels: whole numbers put
// actors on the game's pixel grid, fractions move them smoothly between its pixels. The
// art itself is never resampled: a sprite's pixels are always whole squares.
//
// The screen is drawn on only while the world draws (see world.ts): in the game service's
// `draw` (the ground, through the camera), in an actor's `draw` (around the actor: (0, 0) is
// where it is) and in the game service's `ui` (on the screen itself, over everything).

import { font as gameFont, type TextOptions } from './fonts'
import { darkCss, darkOf, darkerBy, darkerCssBy, gameHasShade, splitOf } from './shade'
import { MIRRORED, turnedAround, type Turn } from './maps'
import { isAnimation, type Animation } from './animation'
import type { Sprite } from './sprites'
import { time } from './time'

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** The screen's canvas. */
let ctx: CanvasRenderingContext2D | null = null
/** What is drawn on now: the screen's canvas, or the actors' layer while shadows are cast. */
let target: Context | null = null
/** Display pixels per game pixel. */
let pixelScale = 1
/**
 * The canvas's size, in display pixels: what falls outside it is not handed to the canvas.
 * The world draws the actors near the screen, and every other one now and then (see "What is
 * drawn" in world.ts): drawn off the screen, an actor costs the canvas nothing, and teaches
 * the world how far from its feet it draws (`reachOf`).
 */
let canvasWidth = 0
let canvasHeight = 0
/** Where (0, 0) is, in display pixels: set by the world for each actor it draws. */
let originX = 0
let originY = 0
/** What is being drawn, or null outside drawing (the screen cannot be used then). */
let phase: 'world' | 'ui' | null = null
/** How many palette steps darker the world is drawn on this frame (`game.darkness`). */
let darkness = 0
/** The text written on the frame being drawn: what `lucarne.ui()` reports. */
let written: { text: string; x: number; y: number }[] = []
let lastWritten: { text: string; x: number; y: number }[] = []
/** The sprites' frames drawn while the editor watches (see `spriteFramesOf`), else null. */
let frames: SpriteFrame[] | null = null

/** A sprite's whole frame as drawn, transparent margins included, in game pixels. */
export interface SpriteFrame {
  x: number
  y: number
  width: number
  height: number
}

function check() {
  if (!phase) throw new Error("The screen can only be drawn on in an actor's draw(), or the game service's draw() and ui().")
  return ctx
}

export const screen = {
  /** Width of the screen, in game pixels. */
  width: 0,
  /** Height of the screen, in game pixels. */
  height: 0,

  /** Fills the whole screen with a color ("#1a1c2c"). */
  clear(color: string) {
    if (!check()) return
    fill(color, 0, 0, screen.width * pixelScale, screen.height * pixelScale)
  },

  /** Fills a rectangle. */
  rect(x: number, y: number, width: number, height: number, color: string) {
    if (!check()) return
    const left = px(x, originX)
    const top = px(y, originY)
    const w = px(x + width, originX) - left
    const h = px(y + height, originY) - top
    if (outside(left, top, w, h)) return
    fill(color, left, top, w, h)
  },

  /**
   * Draws a sprite with its origin pixel on (x, y). By default it plays its frames, looping,
   * on the world's clock (`time.ms`; in `ui()`, the real clock, `time.uiMs`). An animation
   * (see animation.ts) is drawn at its own frame. `frame` picks one: a layer drawn over an
   * animation passes its frame, `{ frame: this.body.frame }`, and has that many frames.
   */
  sprite(drawn: Sprite | Animation, x: number, y: number, options: SpriteOptions = {}) {
    if (!check()) return
    let s: Sprite
    let frame: number
    if (isAnimation(drawn)) {
      if (options.frame !== undefined) throw new Error(`screen.sprite(): an animation has its frame already (${drawn.sprite.name}): pass its sprite to pick a frame.`)
      s = drawn.sprite
      frame = drawn.frame
    } else {
      s = drawn
      if (options.frame === undefined) frame = s.frameAt(clock())
      else {
        frame = options.frame
        if (!Number.isInteger(frame) || frame < 0 || frame >= s.frames) throw new Error(`screen.sprite(): ${s.name} has ${s.frames} frame${s.frames === 1 ? '' : 's'}, frame ${frame} asked.`)
      }
    }
    const flipX = options.flipX ?? false
    const { width: w, height: h } = s
    // Mirrored, the origin pixel stays under (x, y): it moves to the other side of the frame.
    const ox = flipX ? w - 1 - s.origin.x : s.origin.x
    frames?.push({ x: x - ox, y: y - s.origin.y, width: w, height: h })
    const left = px(x, originX) - ox * pixelScale
    const top = px(y, originY) - s.origin.y * pixelScale
    if (outside(left, top, w * pixelScale, h * pixelScale)) return
    paint(s.sheet, frame * w, 0, w, h, left, top, w * pixelScale, h * pixelScale, flipX ? MIRRORED : 0)
  },

  /**
   * Draws a sprite as a box of any size, its top left on (x, y): its middle row and middle
   * column stretch, its edges and corners stay as drawn. A window frame is drawn once and
   * fits any text.
   */
  panel(s: Sprite, x: number, y: number, width: number, height: number) {
    if (!check()) return
    if (outside(px(x, originX), px(y, originY), width * pixelScale, height * pixelScale)) return
    const frame = s.frameAt(clock())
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
        paint(s.sheet, sx + xs[col], ys[row], xs[col + 1] - xs[col], ys[row + 1] - ys[row], left, top, w, h)
      }
    }
  },

  /**
   * Writes text with its top left on (x, y), in the game's font (see fonts.ts). Lines
   * break at "\n", and between words to fit `options.width`.
   */
  text(text: string, x: number, y: number, color: string, options: TextOptions = {}) {
    const c = check()
    const f = options.font ?? gameFont()
    written.push({ text, x, y })
    if (!c) return
    const h = f.cellHeight
    let line = 0
    for (const content of f.lines(text, options.width)) {
      let cx = x
      const top = px(y + line * f.lineHeight, originY)
      for (const ch of content) {
        // A space is blank: nothing to stamp.
        const g = f.glyph(ch)
        const left = px(cx, originX)
        if (c && g && !outside(left, top, g.width * pixelScale, h * pixelScale)) paint(f.tinted(color, g), g.x, g.y, g.width, h, left, top, g.width * pixelScale, h * pixelScale)
        cx += f.advance(ch)
      }
      line++
    }
  },
}

export interface SpriteOptions {
  /** Frame to show (from 0), instead of playing its frames: never with an animation, which has its own. */
  frame?: number
  /** Mirrors the sprite left to right (a character facing west, drawn facing east). */
  flipX?: boolean
}

/** The clock animations play on: the world's, or the UI's (which `game.paused` does not stop). */
function clock() {
  return phase === 'ui' ? time.uiMs : time.ms
}

/** How far from (0, 0) what is drawn reached, in display pixels (see `reachOf`). */
let reached = 0

/** Is a rectangle of display pixels off the canvas? Notes how far from (0, 0) it reaches. */
function outside(left: number, top: number, width: number, height: number) {
  const far = Math.max(Math.abs(left - originX), Math.abs(left + width - originX), Math.abs(top - originY), Math.abs(top + height - originY))
  if (far > reached) reached = far
  return left >= canvasWidth || top >= canvasHeight || left + width <= 0 || top + height <= 0
}

/**
 * Runs `draw` and returns how far from (0, 0) it drew, in game pixels, whether it was on the
 * canvas or not: how far an actor reaches from its feet (see `drawWorld`).
 */
export function reachOf(draw: () => void): number {
  reached = 0
  draw()
  return reached / pixelScale
}

/** A position in game pixels, in display pixels, from an origin in display pixels. */
function px(v: number, origin: number) {
  return origin + Math.round(v * pixelScale)
}

/**
 * Draws a sprite with its origin pixel on (x, y), turned around that pixel (see `turnedAround`
 * in maps.ts), playing its animation: a sprite placed on a map.
 */
export function drawPlacedSprite(s: Sprite, x: number, y: number, turn: Turn) {
  if (!check()) return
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
  paint(s.sheet, s.frameAt(clock()) * s.width, 0, s.width, s.height, left + (w - dw) / 2, top + (h - dh) / 2, dw, dh, turn)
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

// --- Shadows (see shade.ts) ---------------------------------------------------

/** Shadows are cast on the frame being drawn: the game has shade, and the world draws. */
let shadows = false
/** The ground is being drawn: what is painted is noted, to paint it again darker. */
let onGround = false
/** Something cast a shadow on this frame. */
let shaded = false
/** The ground as painted on this frame: a picture's part and where it went, or a fill. */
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
}
/** Kept from frame to frame: only the first `groundCount` are this frame's. */
const ground: Painted[] = []
let groundCount = 0

/** Canvases the size of the screen's: the actors, the shade, the darker ground. */
let layers: { actors: OffscreenCanvasRenderingContext2D; mask: OffscreenCanvasRenderingContext2D; dark: OffscreenCanvasRenderingContext2D } | null = null

function layersOf() {
  if (!layers) {
    const make = () => {
      const c = new OffscreenCanvas(canvasWidth, canvasHeight).getContext('2d')!
      c.imageSmoothingEnabled = false
      return c
    }
    layers = { actors: make(), mask: make(), dark: make() }
  }
  return layers
}

/**
 * Draws a part of a picture, in display pixels, on what is drawn on now. While shadows are
 * cast, its shade goes on the mask instead, and what the ground paints is noted.
 */
function paint(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, turn: Turn = 0) {
  if (shadows && phase === 'world') {
    const split = splitOf(image)
    if (split) {
      image = split.ink
      drawTurned(layersOf().mask, split.shade, sx, sy, sw, sh, dx, dy, dw, dh, turn)
      shaded = true
    }
  }
  // The world darkened (`game.darkness`): the picture's darker copy, made once.
  if (darkness && phase === 'world') image = darkerBy(image, darkness)
  if (shadows && onGround && phase === 'world') note(image, '', sx, sy, sw, sh, dx, dy, dw, dh, turn)
  drawTurned(target!, image, sx, sy, sw, sh, dx, dy, dw, dh, turn)
}

/** Fills a rectangle, in display pixels, on what is drawn on now (and notes it on the ground). */
function fill(color: string, x: number, y: number, w: number, h: number) {
  if (darkness && phase === 'world') color = darkerCssBy(color, darkness)
  if (shadows && onGround) note(null, color, 0, 0, 0, 0, x, y, w, h, 0)
  target!.fillStyle = color
  target!.fillRect(x, y, w, h)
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
  const p = (ground[groundCount++] ??= { image, color, sx, sy, sw, sh, dx, dy, dw, dh, turn })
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
}

/** Called by the world once the ground is drawn: the actors go on their own layer. */
export function beginActors() {
  if (!shadows) return
  onGround = false
  const { actors } = layersOf()
  actors.clearRect(0, 0, canvasWidth, canvasHeight)
  target = actors
}

/**
 * The world is drawn: the ground under the shade, one palette step darker, then the actors
 * over it. The ground is painted again with darker pictures, and kept where the mask is.
 */
function castShadows() {
  if (!shadows || !ctx) return
  const { actors, mask, dark } = layersOf()
  if (shaded) {
    dark.clearRect(0, 0, canvasWidth, canvasHeight)
    for (let i = 0; i < groundCount; i++) {
      const p = ground[i]
      if (p.image) drawTurned(dark, darkOf(p.image), p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh, p.turn)
      else {
        dark.fillStyle = darkCss(p.color)
        dark.fillRect(p.dx, p.dy, p.dw, p.dh)
      }
    }
    dark.globalCompositeOperation = 'destination-in'
    dark.drawImage(mask.canvas, 0, 0)
    dark.globalCompositeOperation = 'source-over'
    ctx.drawImage(dark.canvas, 0, 0)
  }
  ctx.drawImage(actors.canvas, 0, 0)
  stopShadows()
}

function stopShadows() {
  shadows = onGround = shaded = false
  target = ctx
  // The pictures stay referenced by nothing once the frame is drawn.
  for (let i = 0; i < groundCount; i++) ground[i].image = null
  groundCount = 0
}

/**
 * Called by the world: drawing starts, of the world (`darkness` palette steps darker, see
 * `game.darkness`) or of the UI. Clears the frame first.
 */
export function beginDraw(what: 'world' | 'ui', steps = 0) {
  if (what === 'world') {
    darkness = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0
    written = []
    if (ctx) ctx.clearRect(0, 0, screen.width * pixelScale, screen.height * pixelScale)
  } else castShadows()
  phase = what
}

/**
 * Called by the world when it draws a frame (not by the editor's picture of one actor, which
 * shows its shade as saved): the ground comes first, then `beginActors`, then the UI. When the
 * game has shade, shadows are cast from here on.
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
  darkness = 0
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
 * snaps an actor to the grid by the frame of its sprite (see editor/src/actortypes.ts).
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
  target = ctx
  pixelScale = scale
  if (canvasWidth !== (canvas?.width ?? 0) || canvasHeight !== (canvas?.height ?? 0)) layers = null
  canvasWidth = canvas?.width ?? 0
  canvasHeight = canvas?.height ?? 0
}
