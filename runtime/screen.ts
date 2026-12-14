// The game's screen. Games draw in game pixels: the world they show is `screen.width` ×
// `screen.height` of them, the same on every display. The display has its own pixels: each
// game pixel is a square of `scale` × `scale` of them, `scale` being the largest whole number
// that fits (the runner picks it, never the game).
//
// Drawing is recorded, then painted. The game's `draw()` and `ui()` run once per update, and
// what they draw is kept as a list of calls (`Call`), each sprite at its frame:
// the world's picture of that update (see pictures.ts). Each displayed frame paints the last
// pictures, between the last two updates (frame.ts, through render.ts). A guest online
// paints the same calls, sent by the game's host, from its own copy of the sprites.
//
// The screen is drawn on only while the world is recorded: in the game service's `draw` (the
// ground, through the camera), in an actor's `draw` (around the actor: (0, 0) is where it is)
// and in the game service's `ui` (on the screen itself, over everything).

import { checkColor } from './colors'
import { currentPhase } from './phase'
import { Font, font as gameFont, type TextOptions } from './fonts'
import { Shader } from './shader'
import { Sprite } from './sprites'

import type { Player } from './players'

/** What a fill or a text is drawn with: a color (the base shader, fill or text, in it), or a shader. */
export type Paint = string | Shader

/**
 * One drawing call, as recorded: what a guest is sent, and what the screen paints. A sprite or
 * a panel without a shader is drawn through the base one, its art as saved.
 */
export type Call =
  | { op: 'clear'; color: Paint }
  | { op: 'rect'; x: number; y: number; w: number; h: number; color: Paint }
  | { op: 'sprite'; sprite: Sprite; frame: number; x: number; y: number; flip: boolean; shader?: Shader }
  | { op: 'panel'; sprite: Sprite; frame: number; x: number; y: number; w: number; h: number; shader?: Shader }
  | { op: 'text'; text: string; x: number; y: number; color: Paint; font: Font; width?: number }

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

/** Throws unless `p` is a color the engine draws, or a shader: `what` names the call. */
function checkPaint(p: unknown, what: string) {
  if (!(p instanceof Shader)) checkColor(p, what)
}

/** Throws unless `s` is a shader or left out. */
function checkShader(s: unknown, what: string) {
  if (s !== undefined && !(s instanceof Shader)) throw new Error(`${what}: ${JSON.stringify(s) ?? String(s)} is not a shader. Give one by name, shader('flash'), or leave it out.`)
}

function record(): Call[] {
  if (!calls && currentPhase() === 'render') throw new Error('screen drawing in render.ts: the pipeline places what draw() and ui() drew. Draw it there, or into a target with target.draw().')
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

  /**
   * Fills the whole screen with a color: "#rrggbb", "#rrggbbaa" (see-through), or
   * "rgba(r, g, b, a)" with `a` from 0 to 1. Any other color throws. A shader goes wherever a
   * color goes: `shader('fog')` draws every pixel through it.
   */
  clear(color: string | Shader) {
    const c = record()
    checkPaint(color, 'screen.clear')
    c.push({ op: 'clear', color })
  },

  /**
   * Fills a rectangle with a color ("#1a1c2c", see `clear`), or draws it through a shader
   * (`shader('smoke')`): its `at` runs over the rectangle, in game pixels.
   */
  rect(x: number, y: number, width: number, height: number, color: string | Shader) {
    const c = record()
    checkPaint(color, 'screen.rect')
    reach(x, y, width, height)
    c.push({ op: 'rect', x, y, w: width, h: height, color })
  },

  /**
   * Draws a sprite: its frame, its origin pixel where it is placed (`sprite('chest').at(0, -4)`),
   * around the actor drawing it in its `draw()`, on the world in the ground's, on the screen in
   * `ui()`. An animation's is `anim.sprite`, the frame it shows where it is.
   *
   * Through a shader when one is given (`shader('flash')`): it runs over the frame, its `at`
   * in the frame's pixels (mirrored when the sprite is), `picture(at)` the sprite's art.
   */
  sprite(s: Sprite, shader?: Shader) {
    const c = record()
    if (!(s instanceof Sprite)) throw new Error(`screen.sprite() takes a sprite: screen.sprite(sprite('hero')), or an animation's, screen.sprite(this.body.sprite).`)
    checkShader(shader, 'screen.sprite')
    // Mirrored, the origin pixel stays under (x, y): it moves to the other side of the frame.
    const ox = s.flipX ? s.width - 1 - s.origin.x : s.origin.x
    frames?.push({ x: s.x - ox, y: s.y - s.origin.y, width: s.width, height: s.height })
    reach(s.x - ox, s.y - s.origin.y, s.width, s.height)
    c.push(shader ? { op: 'sprite', sprite: s, frame: s.frame, x: s.x, y: s.y, flip: s.flipX, shader } : { op: 'sprite', sprite: s, frame: s.frame, x: s.x, y: s.y, flip: s.flipX })
  },

  /**
   * Draws a sprite's frame as a box of any size, its top left on (x, y): its middle row and
   * middle column stretch, its edges and corners stay as drawn. A window frame is drawn once
   * and fits any text.
   *
   * Through a shader when one is given: its `at` runs over the box drawn, `size` is the box,
   * `picture(at)` the panel's art stretched as it is drawn.
   */
  panel(s: Sprite, x: number, y: number, width: number, height: number, shader?: Shader) {
    const c = record()
    if (!(s instanceof Sprite)) throw new Error(`screen.panel() takes a sprite: screen.panel(sprite('window'), x, y, width, height).`)
    checkShader(shader, 'screen.panel')
    reach(x, y, width, height)
    c.push(shader ? { op: 'panel', sprite: s, frame: s.frame, x, y, w: width, h: height, shader } : { op: 'panel', sprite: s, frame: s.frame, x, y, w: width, h: height })
  },

  /**
   * Writes text with the top of its capitals on y, its first character at x, in the game's
   * font (see fonts.ts): accents rise above y, descenders (g, p) hang below. Lines break at
   * "\n", and between words to fit `options.width`, `font().lineHeight` apart. In a color,
   * as `clear` takes it, or through a shader: each character is drawn through it, its `at` in
   * the character's pixels, `picture(at)` its glyph.
   */
  text(text: string, x: number, y: number, color: string | Shader, options: TextOptions = {}) {
    const c = record()
    checkPaint(color, 'screen.text')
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

/** Called by `loadGame`: the game's resolution, in game pixels, before its code runs. */
export function setScreenSize({ width, height }: { width: number; height: number }) {
  screen.width = width
  screen.height = height
}
