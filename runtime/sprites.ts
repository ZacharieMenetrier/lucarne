// The game's sprites (sprites/*.png + .json), by name.
//
// A sprite, in the code, is a picture: one frame of a sprite's art, at a place, maybe
// mirrored. It never plays by itself, and never changes: `at()` gives the same frame elsewhere.
// Drawing it is one call, and it is drawn where it is placed, around the actor drawing it.
//
//   screen.sprite(sprite('chest'))                       // frame 0, its origin on the actor's feet
//   screen.sprite(sprite('chest', 1).at(0, -4))          // frame 1, four pixels higher
//   screen.sprite(sprite('hero').at(0, 0, true))         // mirrored: facing west
//
// What plays over time is an animation (see animation.ts): `anim.sprite` is the frame it
// shows now, where it is placed.
//
// The editor loads every sprite before the game's code runs, so `sprite()` works anywhere,
// even at the top of a file.
//
// The art holds two more things, drawn on each frame in the editor, that the code reads:
//
// - Boxes (the Box tool), one per tag per frame: `s.box('hurt')` is that frame's box tagged
//   "hurt", placed and mirrored as the picture is, or null when the frame has none. An actor's
//   physics box is one (`Actor.with({ box: sprite('hero').box('solid') })`); `occupy` takes
//   others for queries. See tags.ts.
// - Points, named pixels (a hand, a hat), on every frame: `s.point('hand')`, where another
//   sprite goes, its origin on it.
//
//   const hand = this.body.sprite.point('hand')
//   screen.sprite(sprite('sword').at(hand.x, hand.y))

import { Box } from './collision'
import { TAG_SLOTS, tagSlot, type Tag } from './tags'

/** A box as the art holds it: its tag's slot, and its rectangle in the frame's pixels. */
export interface BoxData {
  tag: number
  x: number
  y: number
  width: number
  height: number
}

/** A sprite as the editor hands it to the engine. */
export interface SpriteData {
  name: string
  frameWidth: number
  frameHeight: number
  /** One duration per sheet column, in milliseconds. */
  durations: number[]
  origin?: { x: number; y: number }
  /** Each frame's boxes, in the frame's pixels (its top left at 0, 0): one per tag at most. */
  boxes?: BoxData[][]
  /** Each frame's points, by name, in the frame's pixels: every frame has every one. */
  points?: Record<string, { x: number; y: number }>[]
  /** The sheet: one frame after the other, left to right. */
  sheet: CanvasImageSource
  /** The layer it is on when placed on a map (see layers.ts): the default one if left out. */
  layer?: string
}

/** @internal A sprite's art: its frames, what is drawn on them, its durations. Shared by every picture of it. */
export class Art {
  readonly name: string
  readonly width: number
  readonly height: number
  readonly origin: { readonly x: number; readonly y: number }
  readonly durations: readonly number[]
  readonly duration: number
  readonly sheet: CanvasImageSource
  /** The layer it is on when placed on a map (see layers.ts), its name; the default one if undefined. */
  readonly layer: string | undefined
  /** Each frame's points, relative to the origin. */
  readonly points: ReadonlyMap<string, Readonly<{ x: number; y: number }>>[]
  /** Each frame's boxes by tag slot, relative to the origin. */
  readonly boxes: (Box | undefined)[][]
  /** The pictures at (0, 0), not mirrored, by frame: `sprite(name, frame)` gives the same one each time. */
  readonly stills: Sprite[]

  constructor(data: SpriteData) {
    this.name = data.name
    this.width = data.frameWidth
    this.height = data.frameHeight
    this.origin = data.origin ?? { x: 0, y: 0 }
    this.durations = data.durations
    this.duration = data.durations.reduce((a, b) => a + b, 0)
    this.sheet = data.sheet
    this.layer = data.layer
    const o = this.origin
    this.points = data.durations.map((_, f) => new Map(Object.entries(data.points?.[f] ?? {}).map(([n, p]) =>
      [n, Object.freeze({ x: p.x - o.x, y: p.y - o.y })])))
    this.boxes = data.durations.map((_, f) => {
      const byTag: (Box | undefined)[] = []
      for (const b of data.boxes?.[f] ?? []) {
        if (Number.isInteger(b.tag) && b.tag >= 0 && b.tag < TAG_SLOTS) byTag[b.tag] = new Box(b.x - o.x, b.y - o.y, b.width, b.height, b.tag)
      }
      return byTag
    })
    this.stills = data.durations.map((_, f) => new Sprite(this, f, 0, 0, false))
  }

  get frames() {
    return this.durations.length
  }

  /** The frame shown `ms` milliseconds into the animation, looping. */
  frameAt(ms: number) {
    if (this.duration <= 0) return 0
    let t = ((ms % this.duration) + this.duration) % this.duration
    for (let i = 0; i < this.durations.length; i++) {
      t -= this.durations[i]
      if (t < 0) return i
    }
    return this.durations.length - 1
  }
}

/**
 * One frame of a sprite, at a place: what `sprite()` and `anim.sprite` give, and what
 * `screen.sprite()` draws. It never changes; `at()` gives another.
 */
export class Sprite {
  /** @internal */
  readonly art: Art
  /** The frame it shows, from 0. */
  readonly frame: number
  /** Where its origin pixel goes, around what draws it (an actor's feet, in its `draw()`). */
  readonly x: number
  readonly y: number
  /** Mirrored left to right, around its origin pixel (a character facing west, drawn facing east). */
  readonly flipX: boolean

  /** @internal */
  constructor(art: Art, frame: number, x: number, y: number, flipX: boolean) {
    this.art = art
    this.frame = frame
    this.x = x
    this.y = y
    this.flipX = flipX
    Object.freeze(this)
  }

  /** Its name: sprites/<name>.png. */
  get name(): string {
    return this.art.name
  }
  /** Size of one frame, in pixels. */
  get width(): number {
    return this.art.width
  }
  get height(): number {
    return this.art.height
  }
  /** The pixel placed on (x, y), in the frame (its top left if not set). */
  get origin(): { readonly x: number; readonly y: number } {
    return this.art.origin
  }
  /** Number of frames. */
  get frames(): number {
    return this.art.frames
  }
  /** Duration of each frame, in milliseconds. */
  get durations(): readonly number[] {
    return this.art.durations
  }
  /** Duration of the whole animation, in milliseconds. */
  get duration(): number {
    return this.art.duration
  }

  /** The same frame with its origin on (x, y), mirrored when `flipX` (not mirrored if left out). */
  at(x: number, y: number, flipX = false): Sprite {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`sprite('${this.name}').at(${x}, ${y}): a place is two numbers.`)
    if (typeof flipX !== 'boolean') throw new Error(`sprite('${this.name}').at(${x}, ${y}, ${String(flipX)}): flipX is true or false.`)
    return new Sprite(this.art, this.frame, x, y, flipX)
  }

  /**
   * Its box tagged `tag` on its frame, where it is placed and mirrored as the picture is, or
   * null when this frame has none (a frame of a hit without a hurt box: the hero can't be hurt
   * then). Throws for a tag the game has not.
   */
  box(tag: Tag): Box | null {
    const b = this.art.boxes[this.frame][tagSlot(tag, `sprite('${this.name}').box(${JSON.stringify(tag)})`)]
    if (!b) return null
    if (!this.x && !this.y && !this.flipX) return b
    // Mirrored around the origin pixel: the column c from it goes to -c.
    const x = this.flipX ? 1 - b.x - b.width : b.x
    return new Box(this.x + x, this.y + b.y, b.width, b.height, b.slot)
  }

  /**
   * Where its point named `name` is on its frame, placed and mirrored as the picture is: draw
   * what it holds there, its own origin on it. Every frame has every point of its sprite.
   */
  point(name: string): Readonly<{ x: number; y: number }> {
    const p = this.art.points[this.frame].get(name)
    if (!p) {
      const names = [...this.art.points[0].keys()].join(', ') || 'none'
      throw new Error(`${this.name} has no point named "${name}" (it has: ${names}). Points are placed in the sprite's card, on the Pixels page.`)
    }
    return { x: this.x + (this.flipX ? -p.x : p.x), y: this.y + p.y }
  }
}

let loaded = new Map<string, Art>()

/** The sprite named `name` (sprites/<name>.png), at frame `frame` (from 0), its origin on (0, 0). */
export function sprite(name: string, frame = 0): Sprite {
  const a = loaded.get(name)
  if (!a) {
    const names = [...loaded.keys()].join(', ') || 'none'
    throw new Error(`No sprite named "${name}" in sprites/ (there are: ${names}).`)
  }
  if (!Number.isInteger(frame) || frame < 0 || frame >= a.frames) throw new Error(`sprite('${name}', ${frame}): ${name} has ${a.frames} frame${a.frames === 1 ? '' : 's'}, from 0.`)
  return a.stills[frame]
}

/** The sprite named `name` at frame 0, or null if the game has none. */
export function findSprite(name: string): Sprite | null {
  return loaded.get(name)?.stills[0] ?? null
}

/** Called by `loadGame`, before the game's code runs. */
export function setSprites(list: SpriteData[]) {
  loaded = new Map(list.map((d) => [d.name, new Art(d)]))
}
