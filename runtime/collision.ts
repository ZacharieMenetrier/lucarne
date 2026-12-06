// Walls: how an actor with a box moves among the solid things of the world.
//
//   this.move(input.x, input.y)   // in a script: slides along walls by itself
//
// An actor's box is its header's (`Actor.with({ box: sprite('hero').box('solid') })`), usually
// drawn on a sprite with the Box tool. It is a rectangle placed around the actor's feet (its
// position, the origin of its sprite), the same on every frame: a box that changed with the
// animation would push the actor into walls. Its tag says what it collides with (see tags.ts).
//
// The walls are given by the caller (see `move` in world.ts): the boxes of tiles, everything
// outside the maps, the boxes of placed sprites and of the other actors, those whose tag
// collides with the mover's. A move goes along x,
// then along y, each stopping at the nearest wall on its way: what the wall stops on one
// axis, the other keeps, so an actor slides along walls. The way is swept, not stepped, so
// no speed goes through a wall, however thin.

import { tagName, tagSlot, type Tag } from './tags'

/** A rectangle in the world, in game pixels. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The walls found for one step of a move: a list whose rectangles are reused from step to
 * step. Thousands of actors moving make tens of thousands of walls each update: made anew,
 * they kept the garbage collector busy.
 */
export class Rects {
  private readonly items: Rect[] = []
  length = 0

  clear() {
    this.length = 0
  }

  add(x: number, y: number, width: number, height: number) {
    const r = this.items[this.length]
    if (r) {
      r.x = x
      r.y = y
      r.width = width
      r.height = height
    } else this.items.push({ x, y, width, height })
    this.length++
  }

  at(i: number): Rect {
    return this.items[i]
  }
}

/**
 * A box: a rectangle in game pixels, (x, y) its top left relative to where it belongs (an
 * actor's feet, a sprite's origin), and its tag (see tags.ts). Drawn on the art with the Box
 * tool, it is read with `sprite.box(tag)`; an actor's `box` is one. Frozen, so that the
 * engine always knows where an actor's is: `as()` gives the same rectangle with another tag.
 *
 *   this.box = this.box!.as('flying')    // the same feet, now crossing water
 */
export class Box implements Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** @internal Its tag's slot. */
  readonly slot: number

  /** @internal */
  constructor(x: number, y: number, width: number, height: number, slot: number) {
    this.x = x
    this.y = y
    this.width = width
    this.height = height
    this.slot = slot
    Object.freeze(this)
  }

  /** Its tag. */
  get tag(): Tag {
    return tagName(this.slot)
  }

  /** The same rectangle with another tag. */
  as(tag: Tag): Box {
    return new Box(this.x, this.y, this.width, this.height, tagSlot(tag, `box.as(${JSON.stringify(tag)})`))
  }
}

/** Pushes into `out` the walls that touch a rectangle of the world (left, top, right, bottom). */
export type Walls = (left: number, top: number, right: number, bottom: number, out: Rects) => void

/** The walls of the move under way (set by `collide`). */
let solidsIn: Walls = () => {}

/**
 * How far a wall may be crossed before it counts. Positions have decimals, and an actor
 * stopped exactly against a wall must not count as inside it on the next move.
 */
const EPS = 1e-6

/**
 * Corners: an actor that runs into the corner of a wall by at most this share of its box's
 * largest side is nudged around it instead of stopping dead. Without it, walking into a
 * corridor one tile wide means lining up to the pixel. The largest side, whatever the way:
 * a box is often wide and flat (the feet of a character seen from above), and the side
 * across a move to the east or west would forgive only a few pixels there, against many
 * going north or south. The nearest open way is taken first, so going round the other side
 * of a short wall stays possible.
 */
const CORNER = 1 / 2

/** The walls of the whole move, found once (see `collide`). */
const path = new Rects()
/** The walls found for a step around a corner. */
const found = new Rects()

/** A box at (x, y): its edges. */
function edges(x: number, y: number, box: Rect) {
  return { l: x + box.x, r: x + box.x + box.width, t: y + box.y, b: y + box.y + box.height }
}

function overlaps(s: Rect, l: number, t: number, r: number, b: number) {
  return s.x < r - EPS && s.x + s.width > l + EPS && s.y < b - EPS && s.y + s.height > t + EPS
}

/**
 * How far a box at (x, y) can go by `d` along one axis before a wall: `d` itself when
 * nothing is in the way. Walls the box is already in are ignored, so an actor placed inside
 * one can always walk out of it. The walls are `among` when given, which must hold every
 * wall of the way (more does not matter: a wall off the way stops nothing); else they are
 * looked up.
 */
function reach(x: number, y: number, box: Rect, axis: 'x' | 'y', d: number, among?: Rects): number {
  if (!d) return 0
  const { l, t, r, b } = edges(x, y, box)
  if (!among) {
    const dx = axis === 'x' ? d : 0
    const dy = axis === 'y' ? d : 0
    found.clear()
    solidsIn(Math.min(l, l + dx), Math.min(t, t + dy), Math.max(r, r + dx), Math.max(b, b + dy), found)
    among = found
  }
  let go = d
  for (let i = 0; i < among.length; i++) {
    const s = among.at(i)
    if (overlaps(s, l, t, r, b)) continue
    if (axis === 'x') {
      if (s.y >= b - EPS || s.y + s.height <= t + EPS) continue
      if (d > 0 && s.x >= r - EPS) go = Math.min(go, Math.max(0, s.x - r))
      if (d < 0 && s.x + s.width <= l + EPS) go = Math.max(go, Math.min(0, s.x + s.width - l))
    } else {
      if (s.x >= r - EPS || s.x + s.width <= l + EPS) continue
      if (d > 0 && s.y >= b - EPS) go = Math.min(go, Math.max(0, s.y - b))
      if (d < 0 && s.y + s.height <= t + EPS) go = Math.max(go, Math.min(0, s.y + s.height - t))
    }
  }
  return go
}

/**
 * After a move along `axis` stopped against a wall with `left` still to go: if the box
 * only clips the wall's corner, how far to slide across (signed), at most `left`; else 0.
 */
function aroundCorner(x: number, y: number, box: Rect, axis: 'x' | 'y', left: number): number {
  const { l, t, r, b } = edges(x, y, box)
  const ahead = Math.sign(left)
  // The walls touching the box on the side it was going to.
  found.clear()
  if (axis === 'x') solidsIn(ahead > 0 ? r : l - 1, t, ahead > 0 ? r + 1 : l, b, found)
  else solidsIn(l, ahead > 0 ? b : t - 1, r, ahead > 0 ? b + 1 : t, found)
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < found.length; i++) {
    const s = found.at(i)
    if (overlaps(s, l, t, r, b)) continue
    const touching =
      axis === 'x'
        ? (ahead > 0 ? Math.abs(s.x - r) : Math.abs(s.x + s.width - l)) <= EPS && s.y < b - EPS && s.y + s.height > t + EPS
        : (ahead > 0 ? Math.abs(s.y - b) : Math.abs(s.y + s.height - t)) <= EPS && s.x < r - EPS && s.x + s.width > l + EPS
    if (!touching) continue
    lo = Math.min(lo, axis === 'x' ? s.y : s.x)
    hi = Math.max(hi, axis === 'x' ? s.y + s.height : s.x + s.width)
  }
  if (lo === Infinity) return 0
  const across = axis === 'x' ? 'y' : 'x'
  const size = Math.max(box.width, box.height)
  // To pass before the walls (up, or left) or after them (down, or right).
  const before = (axis === 'x' ? b : r) - lo
  const after = hi - (axis === 'x' ? t : l)
  const ways = [-before, after].filter((w) => Math.abs(w) <= size * CORNER).sort((p, q) => Math.abs(p) - Math.abs(q))
  for (const w of ways) {
    // Only toward a way that is open: free once there, and free to go on.
    const nx = across === 'x' ? x + w : x
    const ny = across === 'y' ? y + w : y
    if (reach(x, y, box, across, w) !== w) continue
    if (reach(nx, ny, box, axis, ahead) === 0) continue
    return Math.sign(w) * Math.min(Math.abs(w), Math.abs(left))
  }
  return 0
}

/**
 * How long a piece of a straight line is, in game pixels, when its walls are looked up (see
 * `clearLine`): about a tile, so each piece looks at a few cells, and a long line costs what
 * its length does, not the area of the rectangle around it.
 */
const PIECE = 16

/**
 * Could a box at (x, y) go straight by (dx, dy) without entering a wall? The box is swept along
 * the line, so it answers "could it walk there", not only "can it see there"; a box running
 * along a wall's edge does not enter it. Walls the box is already in are ignored, as `move`
 * ignores them. Corners are not nudged around: a line that clips one is not clear.
 */
export function clearLine(x: number, y: number, box: Rect, dx: number, dy: number, walls: Walls): boolean {
  const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / PIECE))
  for (let i = 0; i < pieces; i++) {
    // The walls around this piece of the line: the box swept from one end of it to the other.
    const ax = x + (dx * i) / pieces
    const ay = y + (dy * i) / pieces
    const bx = x + (dx * (i + 1)) / pieces
    const by = y + (dy * (i + 1)) / pieces
    found.clear()
    walls(Math.min(ax, bx) + box.x, Math.min(ay, by) + box.y, Math.max(ax, bx) + box.x + box.width, Math.max(ay, by) + box.y + box.height, found)
    for (let j = 0; j < found.length; j++) if (crosses(x, y, box, dx, dy, found.at(j))) return false
  }
  return true
}

/**
 * Does a box going straight from (x, y) by (dx, dy) enter the wall `s`, which it is not in at
 * the start? The wall grown by the box is where its feet must not go; the line enters it when
 * the parts of the way spent inside it along x and along y overlap.
 */
function crosses(x: number, y: number, box: Rect, dx: number, dy: number, s: Rect): boolean {
  if (overlaps(s, x + box.x, y + box.y, x + box.x + box.width, y + box.y + box.height)) return false
  // Written out per axis, not looped over: this runs for every wall near every line asked.
  let enter = 0
  let exit = 1
  const xlo = s.x - box.x - box.width + EPS
  const xhi = s.x + s.width - box.x - EPS
  if (dx === 0) {
    if (x <= xlo || x >= xhi) return false
  } else {
    const a = (xlo - x) / dx
    const b = (xhi - x) / dx
    enter = Math.max(enter, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
  }
  const ylo = s.y - box.y - box.height + EPS
  const yhi = s.y + s.height - box.y - EPS
  if (dy === 0) {
    if (y <= ylo || y >= yhi) return false
  } else {
    const a = (ylo - y) / dy
    const b = (yhi - y) / dy
    enter = Math.max(enter, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
  }
  return enter < exit
}

/**
 * Moves a box at (x, y) by (dx, dy) among `walls`: along x, then along y, each stopping at
 * the first wall, and around corners it only clips. Returns where it ends, and whether it
 * went the whole way.
 */
export function collide(x: number, y: number, box: Rect, dx: number, dy: number, walls: Walls) {
  solidsIn = walls
  // The walls of both steps at once, around the whole move: looking them up (the tiles, the
  // actors near) is most of a move's cost, and the step along y stays inside that area.
  const l = x + box.x
  const t = y + box.y
  path.clear()
  walls(Math.min(l, l + dx), Math.min(t, t + dy), Math.max(l, l + dx) + box.width, Math.max(t, t + dy) + box.height, path)
  let whole = true
  const gx = reach(x, y, box, 'x', dx, path)
  x += gx
  if (gx !== dx) {
    whole = false
    if (!dy) y += aroundCorner(x, y, box, 'x', dx - gx)
  }
  // Still inside the area looked up: a step around a corner (which moves y) only comes
  // when there is no step along y.
  const gy = reach(x, y, box, 'y', dy, path)
  y += gy
  if (gy !== dy) {
    whole = false
    if (!dx) x += aroundCorner(x, y, box, 'y', dy - gy)
  }
  return { x, y, whole }
}
