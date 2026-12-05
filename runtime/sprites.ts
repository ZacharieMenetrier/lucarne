// The game's sprites (sprites/*.png + .json), by name.
//
//   const hero = sprite('hero')
//   screen.sprite(hero, x, y)        // its origin pixel lands on (x, y)
//
// The editor loads every sprite before the game's code runs, so `sprite()` works
// anywhere, even at the top of a file.
//
// A sprite may have a box, drawn on it in the editor with the Box tool: the body that walls
// and other actors stop. An actor has it when its header takes it,
// `Actor.with({ box: sprite('hero').box })`, never by its name (see `Actor`).
//
// A sprite may have points, placed on each frame in its card: where another sprite is
// attached (a hand, a hat). The engine only says where they are; the game draws what it
// attaches there, its origin on the point:
//
//   const hand = this.body.point('hand')               // at the frame it shows
//   screen.sprite(sprite('sword'), hand.x, hand.y)

import type { Box } from './collision'

/** A sprite as the editor hands it to the engine. */
export interface SpriteData {
  name: string
  frameWidth: number
  frameHeight: number
  /** One duration per sheet column, in milliseconds. */
  durations: number[]
  origin?: { x: number; y: number }
  /** Its box, in the frame's pixels (its top left at 0, 0), if drawn. */
  box?: Box
  /** Each frame's points, by name, in the frame's pixels: every frame has every one. */
  points?: Record<string, { x: number; y: number }>[]
  /** The sheet: one frame after the other, left to right. */
  sheet: CanvasImageSource
}

export class Sprite {
  readonly name: string
  /** Size of one frame, in pixels. */
  readonly width: number
  readonly height: number
  /** The pixel placed on the position given to `screen.sprite` (top left if not set). */
  readonly origin: { readonly x: number; readonly y: number }
  /**
   * Its box, relative to its origin (where an actor drawing it at (0, 0) stands), as an
   * actor's `box` is; null if none is drawn. Frozen, like an actor's.
   */
  readonly box: Readonly<Box> | null
  /** Duration of each frame, in milliseconds. */
  readonly durations: readonly number[]
  /** Duration of the whole animation, in milliseconds. */
  readonly duration: number
  /** @internal */
  readonly sheet: CanvasImageSource
  /** @internal Each frame's points, relative to the origin. */
  private readonly points: ReadonlyMap<string, Readonly<{ x: number; y: number }>>[]

  /** @internal */
  constructor(data: SpriteData) {
    this.name = data.name
    this.width = data.frameWidth
    this.height = data.frameHeight
    this.origin = data.origin ?? { x: 0, y: 0 }
    const b = data.box
    this.box = b ? Object.freeze({ x: b.x - this.origin.x, y: b.y - this.origin.y, width: b.width, height: b.height }) : null
    this.durations = data.durations
    this.duration = data.durations.reduce((a, b) => a + b, 0)
    this.sheet = data.sheet
    this.points = data.durations.map((_, f) => new Map(Object.entries(data.points?.[f] ?? {}).map(([n, p]) =>
      [n, Object.freeze({ x: p.x - this.origin.x, y: p.y - this.origin.y })])))
  }

  /**
   * Where a point placed on it in the editor is, on frame `frame` (from 0), relative to its
   * origin: draw what it holds there, its own origin on it. Drawn mirrored (`flipX`), the
   * point is at `-x`. An animation gives the point at the frame it shows: `anim.point('hand')`.
   */
  point(name: string, frame = 0): Readonly<{ x: number; y: number }> {
    if (!Number.isInteger(frame) || frame < 0 || frame >= this.frames) throw new Error(`point('${name}', ${frame}): ${this.name} has ${this.frames} frame${this.frames === 1 ? '' : 's'}, from 0.`)
    const p = this.points[frame].get(name)
    if (!p) {
      const names = [...this.points[0].keys()].join(', ') || 'none'
      throw new Error(`${this.name} has no point named "${name}" (it has: ${names}). Points are placed in the sprite's card, on the Pixels page.`)
    }
    return p
  }

  /** Number of animation frames. */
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

let loaded = new Map<string, Sprite>()

/** The sprite named `name` (sprites/<name>.png). */
export function sprite(name: string): Sprite {
  const s = loaded.get(name)
  if (!s) {
    const names = [...loaded.keys()].join(', ') || 'none'
    throw new Error(`No sprite named "${name}" in sprites/ (there are: ${names}).`)
  }
  return s
}

/** The sprite named `name`, or null if the game has none. */
export function findSprite(name: string): Sprite | null {
  return loaded.get(name) ?? null
}

/** Called by `loadGame`, before the game's code runs. */
export function setSprites(list: SpriteData[]) {
  loaded = new Map(list.map((d) => [d.name, new Sprite(d)]))
}
