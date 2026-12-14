// A displayed frame, and the building blocks a pipeline draws it with. Every displayed frame,
// the engine makes a `Frame` from the picture shown (see pictures.ts): the camera and each
// actor `alpha` of the way between the last two updates, the visible things of each layer,
// the ground and the UI; then it hands the frame to `render` (render.ts), which says where
// everything goes. It is the same on every machine: a guest online renders the host's
// pictures as the host renders its own.
//
//   frame.screen                                   // the target the player sees
//   frame.target(width, height, density)           // a texture for this frame
//   target.draw(things, { offset, blend, keep })   // things land in it, each through its shader
//   target.pass(shader, inputs)                    // one shader over the whole target
//   target.clear(color)
//
// A target has an area in game pixels and `density` of its pixels per game pixel: the screen
// has `frame.scale` (display pixels), a target of density 1 has game pixels. Every target,
// the screen too, starts the frame transparent; the engine reuses their memory from frame to
// frame, so a pipeline keeps no state. What the world holds is drawn through the camera,
// `offset` game pixels further; the UI on the target itself.
//
// Painting is the painter's (paint.ts): WebGL2 for the screen (gpu/webgl.ts). `attachScreen`
// gives the frame its painter; without one, a frame still notes the text it writes (the AI
// handle's `ui()`), and paints nothing.

import { colorOf } from './colors'
import { TICK_RATE } from './game'
import { layerCount, layerName } from './layers'
import { drawMaps } from './maps'
import { Quads, expandCalls, expandInto, expandPlaced, setOrigin, type Blend, type Keep, type Painter, type Surface } from './paint'
import { render } from './render'
import { screen as gameScreen, valuesOf, type Call, type RenderValues } from './screen'
import { sceneryNear, type Scenery } from './world'
import { webglPainter } from './gpu/webgl'
import { Shader, type Shaders } from './shader'
import { Sprite } from './sprites'
import { blame, inPhase } from './phase'
import type { Turn } from './maps'
import type { Picture } from './pictures'

/**
 * Something a layer holds besides its tiles, the ground, the UI, or a layer's tiles: what
 * `target.draw` takes. Each is drawn through its own shader.
 */
export class Thing {
  /** @internal */
  constructor(
    /** Where it is in the world, in game pixels: an actor's feet (between its last two places), a placed sprite's origin. */
    readonly x: number,
    readonly y: number,
    /** Its creation order: an actor's, or a placed sprite's (behind the actors at the same y). */
    readonly order: number,
    /** Its layer, by its place from the bottom. */
    readonly layer: number,
    /** @internal What it draws: an actor's calls, a placed sprite, or a layer's tiles (its place from the bottom). */
    readonly shows: { calls: readonly Call[]; onScreen: boolean } | { placed: Sprite; turn: Turn } | { tiles: number },
  ) {}

  /**
   * What its `draw()` set with `screen.set`, over the defaults render.ts declares: a placed
   * sprite and a layer's tiles hold the defaults. The last update's, never between two.
   */
  get values(): Readonly<RenderValues> {
    return valuesOf('calls' in this.shows ? this.shows.calls : NO_CALLS)
  }
}

const NO_CALLS: readonly Call[] = []

/** A layer of the frame, from the bottom: its tiles, and its things in no order. */
export interface FrameLayer {
  readonly name: string
  readonly tiles: Thing
  readonly things: Thing[]
}

/** What `draw` takes besides the things. */
export interface DrawOptions {
  /** Game pixels added to where every thing lands. */
  offset?: { x: number; y: number }
  /** 'normal' (over what is there), 'add' or 'multiply'. */
  blend?: Blend
  /** Keeps only the 'opaque' or the 'see-through' pixels of what is drawn ('all' by default). */
  keep?: Keep
}

/** A texture a pipeline draws into, or the screen. */
export class Target {
  /** @internal */
  constructor(
    private readonly frame: FrameState,
    /** Its area, in game pixels. */
    readonly width: number,
    readonly height: number,
    /** Its pixels per game pixel. */
    readonly density: number,
    /** @internal */
    readonly surface: Surface,
  ) {}

  /** Draws things into the target, each through its own shader, in the order given. */
  draw(things: Thing | readonly Thing[], options: DrawOptions = {}) {
    const f = this.frame
    const d = this.density
    const ox = options.offset?.x ?? 0
    const oy = options.offset?.y ?? 0
    const q = f.quads
    q.count = 0
    expandInto(q, d, this.surface.width, this.surface.height)
    try {
      for (const t of Array.isArray(things) ? (things as readonly Thing[]) : [things as Thing]) drawThing(f, t, this, ox, oy)
    } finally {
      expandInto(null, 1, 0, 0)
    }
    f.painter?.quads(this.surface, q.list, q.count, options.blend ?? 'normal', options.keep ?? 'all')
  }

  /**
   * Runs a shader once per pixel of the whole target, other targets as its inputs, by the names
   * its shader gives them (`uniform sampler2D world;`: `{ world: aTarget }`). Its other values
   * are its defaults, or the ones given: `pass(shader('present').with({ shift }), { world })`.
   */
  pass(shader: keyof Shaders | Shader, inputs: Record<string, Target> = {}) {
    const look = shader instanceof Shader ? shader : null
    const name = look ? look.name : shader
    if (typeof name !== 'string') throw new Error(`pass(${JSON.stringify(shader) ?? String(shader)}): give a shader by name, 'glow', or shader('glow').with({ … }).`)
    if (look) {
      for (const [k, v] of Object.entries(look.values)) if (v instanceof Sprite) throw new Error(`pass(shader('${name}')): ${k} is read from a target in a pass: give it in the inputs, pass(shader, { ${k}: aTarget }), not a sprite.`)
    }
    const list = Object.entries(inputs).map(([n, t]) => {
      if (!(t instanceof Target)) throw new Error(`pass('${name}', { ${n} }): an input is a target, made with frame.target().`)
      return { name: n, from: t.surface, density: t.density, width: t.width, height: t.height }
    })
    this.frame.painter?.pass(this.surface, name as string, look, this.width, this.height, list)
  }

  /** Fills the whole target with a color ("#00000000" empties it). */
  clear(color: string) {
    const c = colorOf(color)
    if (!c) throw new Error(`clear(${JSON.stringify(color)}): not a color. Write "#rrggbb", "#rrggbbaa" or rgba(r, g, b, a).`)
    this.frame.painter?.clear(this.surface, c)
  }
}

/** What a pipeline gets for one displayed frame. */
export interface Frame {
  /** What the player sees: `width` × `height` game pixels at `scale` display pixels each. */
  readonly screen: Target
  readonly width: number
  readonly height: number
  readonly scale: number
  /** Where the camera's top left is in the world, in game pixels, between the last two updates. */
  readonly camera: { readonly x: number; readonly y: number }
  /** The game's clock, in seconds, between the last two updates. */
  readonly time: number
  /**
   * What the game service set with `screen.set` in its `draw()`, then its `ui()`, over the
   * defaults render.ts declares. The last update's, never between two.
   */
  readonly values: Readonly<RenderValues>
  /** The game service's `draw()`: the ground, through the camera. */
  readonly ground: Thing
  /** The layers, from the bottom. */
  readonly layers: readonly FrameLayer[]
  /** The game service's `ui()`, on the screen itself. */
  readonly ui: Thing
  /** A texture for this frame, `width` × `height` game pixels, `density` of its pixels per game pixel, transparent. */
  target(width: number, height: number, density: number): Target
}

/** What the building blocks share while a frame is rendered. */
interface FrameState {
  painter: Painter | null
  frame: Frame
  camX: number
  camY: number
  /** The picture's clock, in milliseconds: what animated tiles and placed sprites show. */
  ms: number
  quads: Quads
  /** The text written on the screen, in order, when it is noted (see `writtenText`). */
  written: { text: string; x: number; y: number }[] | null
}

function drawThing(f: FrameState, t: Thing, into: Target, ox: number, oy: number) {
  const d = into.density
  const s = t.shows
  if ('calls' in s) {
    if (s.onScreen) setOrigin(Math.round(ox * d), Math.round(oy * d))
    else setOrigin(Math.round((t.x - f.camX + ox) * d), Math.round((t.y - f.camY + oy) * d))
    expandCalls(s.calls)
    if (into === f.frame.screen && f.written) for (const c of s.calls) if (c.op === 'text') f.written.push({ text: c.text, x: c.x, y: c.y })
  } else if ('placed' in s) {
    setOrigin(Math.round((t.x - f.camX + ox) * d), Math.round((t.y - f.camY + oy) * d))
    expandPlaced(s.placed, s.turn, f.ms)
  } else {
    setOrigin(Math.round((t.x - f.camX + ox) * d), Math.round((t.y - f.camY + oy) * d))
    // The tiles the target's area shows, around the camera.
    drawMaps(f.camX - ox, f.camY - oy, into.width, into.height, s.tiles, f.ms)
  }
}

// --- The screen ---------------------------------------------------------------------

/** The screen's painter, and its display pixels per game pixel. */
let painter: Painter | null = null
let pixelScale = 1
/** The pipeline: the engine's render.ts, unless the game has its own (`useRender`). */
let pipeline: (frame: Frame) => void = render
/** Whether it is the game's: then its errors are blamed on render.ts. */
let gamePipeline = false
/** The text written on the last frame shown: what `lucarne.ui()` reports. */
let lastWritten: readonly { text: string; x: number; y: number }[] = []
const quads = new Quads()
const sceneryFound: Scenery[] = []

/**
 * Makes the painter of a canvas the game is shown on: WebGL2. @internal The tests' fake
 * browser, which has no WebGL2, sets its own (tests/browser.ts).
 */
export let painterOf: (canvas: HTMLCanvasElement) => Painter | null = webglPainter

/** @internal */
export function setPainterOf(make: (canvas: HTMLCanvasElement) => Painter | null) {
  painterOf = make
}

/**
 * Points the screen at a painter (or at nothing), `scale` display pixels per game pixel: the
 * runner's, called again whenever its canvas is resized.
 */
export function attachScreen(p: Painter | null, scale = 1) {
  painter = p
  pixelScale = scale
}

/**
 * @internal Renders frames with another pipeline: a game's own render.ts (engine.ts), a
 * test's; null for the engine's. Reset by `loadGame`.
 */
export function useRender(fn: ((frame: Frame) => void) | null) {
  pipeline = fn ?? render
  gamePipeline = fn !== null
}

/**
 * Runs the pipeline on a frame, in the `render` phase (phase.ts): it sees the frame, never the
 * world, and changes nothing. An error in a game's own is the game's: it names render.ts.
 */
function runPipeline(frame: Frame) {
  try {
    inPhase('render', () => pipeline(frame))
  } catch (err) {
    throw gamePipeline ? blame(err, 'render.ts') : err
  }
}

/** Display pixels per game pixel. */
export function screenScale() {
  return pixelScale
}

/** The text written on the screen on the last frame shown, in screen order. */
export function writtenText(): readonly { text: string; x: number; y: number }[] {
  return lastWritten
}

/**
 * Builds the frame of a picture, `alpha` (0 to 1) of the way between the update before and
 * the one it shows, its screen `screen` at `scale` pixels per game pixel.
 */
function frameOf(pic: Picture, alpha: number, p: Painter | null, screenSurface: Surface, scale: number, written: FrameState['written']): Frame {
  const camX = lerp(pic.camera.fx, pic.camera.x, alpha)
  const camY = lerp(pic.camera.fy, pic.camera.y, alpha)
  const width = gameScreen.width
  const height = gameScreen.height
  const layers: FrameLayer[] = []
  for (let i = 0, n = layerCount(); i < n; i++) layers.push({ name: layerName(i), tiles: new Thing(0, 0, 0, i, { tiles: i }), things: [] })
  const layerOf = (i: number) => layers[Math.min(Math.max(i, 0), layers.length - 1)]
  for (const d of pic.actors) layerOf(d.layer).things.push(new Thing(lerp(d.fx, d.x, alpha), lerp(d.fy, d.y, alpha), d.order, d.layer, { calls: d.calls, onScreen: false }))
  sceneryFound.length = 0
  for (const s of sceneryNear(camX, camY, camX + width, camY + height, sceneryFound)) layerOf(s.layer).things.push(new Thing(s.x, s.y, s.order, s.layer, { placed: s.sprite, turn: s.turn }))
  const state = { painter: p, camX, camY, ms: pic.ms, quads, written } as FrameState
  const frame: Frame = {
    screen: new Target(state, width, height, scale, screenSurface),
    width,
    height,
    scale,
    camera: { x: camX, y: camY },
    time: timeOf(pic, alpha),
    values: valuesOf(pic.ground, pic.ui),
    ground: new Thing(0, 0, 0, 0, { calls: pic.ground, onScreen: false }),
    layers,
    ui: new Thing(0, 0, 0, 0, { calls: pic.ui, onScreen: true }),
    target(w: number, h: number, density: number) {
      if (!(w > 0 && h > 0 && density > 0)) throw new Error(`frame.target(${w}, ${h}, ${density}): a target has a width, a height and a density above 0.`)
      const surface = p ? p.target(Math.ceil(w * density), Math.ceil(h * density)) : { width: Math.ceil(w * density), height: Math.ceil(h * density) }
      return new Target(state, w, h, density, surface)
    },
  }
  state.frame = frame
  return frame
}

/** Renders a picture on the screen, `alpha` (0 to 1) of the way between the update before and the one it shows. */
export function paintPicture(pic: Picture, alpha: number) {
  const written: { text: string; x: number; y: number }[] = []
  // While the painter cannot paint (a lost context), the frame is still rendered without it:
  // the text it writes is noted, and a game's render.ts fails as it would.
  const p = painter?.begin(timeOf(pic, alpha)) ? painter : null
  try {
    const frame = frameOf(pic, alpha, p, p?.screen ?? { width: 0, height: 0 }, pixelScale, written)
    p?.clear(frame.screen.surface, TRANSPARENT)
    runPipeline(frame)
  } finally {
    p?.end()
    lastWritten = written
  }
}

/**
 * Renders a picture as it is shown when the last update is done, at one pixel per game pixel,
 * and reads it back: straight RGBA, rows from the top (the AI handle's `picture()`). Null
 * without a painter, or while it cannot paint.
 */
export function pictureImage(pic: Picture): ImageData | null {
  const p = painter
  if (!p || !p.begin(timeOf(pic, 1))) return null
  try {
    const into = p.target(gameScreen.width, gameScreen.height)
    runPipeline(frameOf(pic, 1, p, into, 1, null))
    return new ImageData(p.read(into), gameScreen.width, gameScreen.height)
  } finally {
    p.end()
  }
}

const TRANSPARENT = [0, 0, 0, 0] as const

function timeOf(pic: Picture, alpha: number) {
  return Math.max(0, pic.ms / 1000 + (alpha - 1) / TICK_RATE)
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}
