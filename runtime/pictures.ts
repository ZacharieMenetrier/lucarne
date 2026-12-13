// What each player sees: the world's pictures, recorded once per update, painted on every
// displayed frame.
//
// After each update, the engine records a picture for every player (`recordPictures`): the
// game service's ground, the actors near their camera, the game's UI drawn for them. Each
// actor's `draw()` runs once, for everyone; an actor whose `draw()` reads `screen.viewer` is
// drawn once per player instead (a marker over your own hero). `ui()` runs once per player.
// The maps' tiles and the sprites they place are not recorded: the painter draws them from
// the maps, around the camera, as a guest online does from its own copy of the game.
//
// A displayed frame paints player 1's picture (`paintPicture`), `alpha` of the way between
// the update before and the last one: each actor between where it was and where it is, the
// camera too, and the actors sorted by where they are shown (the lower one in front). On
// displays faster than the updates (120 Hz, 144 Hz…) motion stays smooth, and the game's
// code never sees it. A guest paints the pictures the host sends it the same way.
//
// Recorded rather than drawn at each frame: what a frame shows never depends on how often
// the display refreshes, a picture can be sent to a guest, and `draw()` runs 60 times a
// second whatever the display.

import { blame, inPhase } from './phase'
import { layerCount } from './layers'
import { drawMaps, editedCells, worldText } from './maps'
import { beginDraw, beginGround, beginLayer, beginLayerActors, drawPlacedSprite, endLayer, endDraw, paintCalls, reachOf, recordCalls, screen, screenScale, setOrigin, attachScreen, type Call } from './screen'
import { currentUpdate, time } from './time'
import { players } from './players'
import { camera, drawMargin, noteReach, sceneryNear, shownAt, tracksNear, worldActors, trackOf, type Actor, type Camera, type Scenery, type Track } from './world'

/** An actor as recorded: where it was and where it is, and what it drew around itself. */
export interface Drawn {
  /** Its creation order: who it is from picture to picture, and its place among actors at the same y. */
  order: number
  /** Where it is, and where it was before the update it moved in (the same when it did not move, or jumped). */
  x: number
  y: number
  fx: number
  fy: number
  /** Its layer, by its place from the bottom (see layers.ts). */
  layer: number
  calls: Call[]
}

/** What a player sees after an update. */
export interface Picture {
  /** The update it shows. */
  update: number
  /** `time.ms` then: the clock the sprites placed on the maps play on. */
  ms: number
  /** The camera, and where it was before the update (the same when it jumped). */
  camera: { x: number; y: number; fx: number; fy: number }
  /** The game service's `draw()`, in world pixels. */
  ground: Call[]
  /** The actors near the camera, in creation order. */
  actors: Drawn[]
  /** The game service's `ui()`, in screen pixels. */
  ui: Call[]
  /** Which maps are in the world (see `worldText` in maps.ts): a guest online paints them too. */
  world: string
  /**
   * The cells the game changed that the camera sees, `"<map> <place>"` to what each holds (see
   * `editedCells` in maps.ts): a guest online paints them as the host has them. Empty for a
   * game that changes none.
   */
  cells: Map<string, string>
}

/** Who sees a picture: a player (see players.ts), or a camera alone (tests). */
export interface Viewer {
  readonly camera: Camera
}

/** Every actor is drawn at least once in this many pictures, wherever it is (see `recordPictures`). */
const RENEW = 30

/** The pictures of the last update, by viewer. */
let pictures = new Map<Viewer, Picture>()
/** Pictures recorded since the world was emptied (0: none yet, every actor is drawn). */
let recorded = 0
/** Where the turn of actors drawn wherever they are is. */
let turn = 0
const near: Track[] = []
const candidates: Track[] = []

/** Runs a piece of game code, naming `who` if it throws. */
function blamed(who: string, fn: () => void) {
  try {
    fn()
  } catch (err) {
    throw blame(err, who)
  }
}

/**
 * Records a picture for each viewer (player 1 first): `ground` is the game service's `draw()`,
 * `ui` its `ui()`. Called by the engine after the game starts and after every update.
 *
 * Which actors are drawn: the ones near a camera, within how far any actor has drawn from its
 * feet plus how far one moved in the last update. An actor far away may start drawing
 * something larger (a beam across the screen): so every actor is also drawn once in a while,
 * in turn (RENEW), wherever it is, only to learn how far it reaches; and the first picture of a
 * world draws them all.
 */
export function recordPictures(viewers: readonly Viewer[], ground?: () => void, ui?: () => void) {
  if (!viewers.length) return
  const frame = ++recorded
  const now = currentUpdate()
  const first = viewers[0]
  const margin = drawMargin() + 1
  candidates.length = 0
  const actors = worldActors()
  if (frame === 1) {
    for (const a of actors) {
      const k = trackOf(a)
      if (k.removed) continue
      k.drawnAt = frame
      candidates.push(k)
    }
  } else {
    for (const v of viewers) {
      const c = v.camera
      // Where the picture shows the world: the camera moved by its offset, at both ends.
      const at = shownAt(c)
      const fromX = c.fromX + at.x - c.x
      const fromY = c.fromY + at.y - c.y
      const left = Math.min(at.x, fromX)
      const top = Math.min(at.y, fromY)
      near.length = 0
      tracksNear(left - margin, top - margin, Math.max(at.x, fromX) + screen.width + margin, Math.max(at.y, fromY) + screen.height + margin, near)
      for (const k of near) {
        if (k.drawnAt === frame) continue
        k.drawnAt = frame
        candidates.push(k)
      }
    }
    const n = actors.length
    const count = Math.min(n, Math.ceil(n / RENEW))
    for (let i = 0; i < count; i++) {
      const k = trackOf(actors[(turn + i) % n])
      if (k.removed || k.drawnAt === frame) continue
      k.drawnAt = frame
      candidates.push(k)
    }
    turn = n ? (turn + count) % n : 0
  }
  candidates.sort((a, b) => a.order - b.order)

  // Each actor once for all, or once per viewer when its draw() reads `screen.viewer`.
  const shared: (Drawn | null)[] = []
  const own = new Map<number, Map<Viewer, Drawn>>()
  inPhase('draw', () => {
    for (const k of candidates) {
      const a = k.actor
      if (!a.draw) {
        shared.push(null)
        continue
      }
      const between = k.movedAt === now && k.jumpedAt !== now
      const make = (viewer: Viewer) => {
        const calls: Call[] = []
        let read = false
        const r = reachOf(() => {
          read = recordCalls(calls, viewer, () => blamed(k.label(), () => a.draw!()))
        })
        noteReach(r)
        const d: Drawn = { order: k.order, x: k.x, y: k.y, fx: between ? k.fromX : k.x, fy: between ? k.fromY : k.y, layer: k.layer, calls }
        return { d, read }
      }
      const { d, read } = make(first)
      shared.push(d)
      if (read && viewers.length > 1) {
        const mine = new Map<Viewer, Drawn>([[first, d]])
        for (const v of viewers) if (v !== first) mine.set(v, make(v).d)
        own.set(k.order, mine)
      }
    }
  })

  // The ground, once for all unless it reads `screen.viewer`.
  const groundOf = new Map<Viewer, Call[]>()
  if (ground) {
    inPhase('draw', () => {
      const calls: Call[] = []
      const read = recordCalls(calls, first, () => blamed('service game', ground))
      for (const v of viewers) groundOf.set(v, calls)
      if (read) for (const v of viewers) {
        if (v === first) continue
        const mine: Call[] = []
        recordCalls(mine, v, () => blamed('service game', ground))
        groundOf.set(v, mine)
      }
    })
  }

  const next = new Map<Viewer, Picture>()
  const ms = time.ms
  const world = worldText()
  // What was just drawn may reach further than any drawing before.
  const seenMargin = drawMargin() + 1
  for (const v of viewers) {
    const c = v.camera
    // The offset moves both ends alike: a shake is where it is at each update, never on the way.
    const at = shownAt(c)
    const fx = (c.jumped ? c.x : c.fromX) + at.x - c.x
    const fy = (c.jumped ? c.y : c.fromY) + at.y - c.y
    const left = Math.min(at.x, fx) - seenMargin
    const top = Math.min(at.y, fy) - seenMargin
    const right = Math.max(at.x, fx) + screen.width + seenMargin
    const bottom = Math.max(at.y, fy) + screen.height + seenMargin
    const seen: Drawn[] = []
    candidates.forEach((k, i) => {
      const d = own.get(k.order)?.get(v) ?? shared[i]
      if (!d) return
      // Seen by this camera: from where it was to where it is.
      if (Math.max(d.x, d.fx) < left || Math.min(d.x, d.fx) > right || Math.max(d.y, d.fy) < top || Math.min(d.y, d.fy) > bottom) return
      seen.push(d)
    })
    const uiCalls: Call[] = []
    if (ui) inPhase('ui', () => recordCalls(uiCalls, v, () => blamed('service game', ui)))
    const cells = new Map<string, string>()
    editedCells(left, top, right, bottom, cells)
    next.set(v, { update: now, ms, camera: { x: at.x, y: at.y, fx, fy }, ground: groundOf.get(v) ?? [], actors: seen, ui: uiCalls, world, cells })
  }
  pictures = next
}

/** The last picture recorded for a viewer, if any. */
export function pictureOf(v: Viewer): Picture | null {
  return pictures.get(v) ?? null
}

/** Forgets every picture (the world is emptied). */
export function resetPictures() {
  pictures = new Map()
  recorded = 0
  turn = 0
}

/** What is painted in depth order: an actor, or a sprite placed on a map. */
interface Shown {
  y: number
  order: number
  x: number
  layer: number
  drawn: Drawn | null
  placed: Scenery | null
}
const shownList: Shown[] = []
const sceneryFound: Scenery[] = []

/**
 * Paints a picture on the screen, `alpha` (0 to 1) of the way between the update before and
 * the one it shows: first the ground (through the camera), then each layer from the bottom
 * (see layers.ts): its tiles, then its actors and the sprites the maps place on it, from the
 * top of the world down; then the UI, on the screen itself. Shadows fall on the ground and on
 * the tiles of their own layer and under it (see shade.ts).
 *
 * Positions are rounded to display pixels only once, relative to the camera: an actor the
 * camera follows stays perfectly still on screen while the world scrolls behind it.
 */
export function paintPicture(pic: Picture, alpha: number) {
  const scale = screenScale()
  const camX = lerp(pic.camera.fx, pic.camera.x, alpha)
  const camY = lerp(pic.camera.fy, pic.camera.y, alpha)
  beginDraw('world')
  try {
    beginGround()
    setOrigin(Math.round(-camX * scale), Math.round(-camY * scale))
    paintCalls(pic.ground)

    shownList.length = 0
    for (const d of pic.actors) shownList.push({ y: lerp(d.fy, d.y, alpha), x: lerp(d.fx, d.x, alpha), order: d.order, layer: d.layer, drawn: d, placed: null })
    sceneryFound.length = 0
    for (const s of sceneryNear(camX, camY, camX + screen.width, camY + screen.height, sceneryFound)) shownList.push({ y: s.y, x: s.x, order: s.order, layer: s.layer, drawn: null, placed: s })
    // By layer, then y, then creation order: the lower one in front, a placed sprite behind an actor at the same y.
    shownList.sort((a, b) => a.layer - b.layer || a.y - b.y || a.order - b.order)
    let next = 0
    for (let layer = 0, n = layerCount(); layer < n; layer++) {
      beginLayer()
      setOrigin(Math.round(-camX * scale), Math.round(-camY * scale))
      drawMaps(camX, camY, screen.width, screen.height, layer, pic.ms)
      beginLayerActors()
      for (; next < shownList.length && shownList[next].layer <= layer; next++) {
        const s = shownList[next]
        setOrigin(Math.round((s.x - camX) * scale), Math.round((s.y - camY) * scale))
        if (s.placed) drawPlacedSprite(s.placed.sprite, 0, 0, s.placed.turn, pic.ms)
        else paintCalls(s.drawn!.calls)
      }
      endLayer()
    }

    beginDraw('ui')
    setOrigin(0, 0)
    paintCalls(pic.ui)
  } finally {
    endDraw()
  }
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

/**
 * Records and paints the world at once, for player 1's camera (`camera`): `ground` and `ui` as
 * the game service's. What tests and the AI handle's `picture()` use.
 */
export function drawWorld(alpha: number, ground?: () => void, ui?: () => void, viewers: readonly Viewer[] = [defaultViewer]) {
  recordPictures(viewers, ground, ui)
  paintPicture(pictures.get(viewers[0])!, alpha)
}

/** Player 1's camera, when no player is given. */
const defaultViewer: Viewer = { camera }

/**
 * Draws one actor by itself on a canvas, one canvas pixel per game pixel, its position at
 * (x, y): the editor's picture of an actor. Draws nothing else, and leaves the screen
 * detached. Run it in the `picture` phase.
 */
export function drawActorOn(actor: Actor, canvas: HTMLCanvasElement | OffscreenCanvas, x: number, y: number) {
  const calls: Call[] = []
  recordCalls(calls, players[0] ?? null, () => actor.draw?.())
  attachScreen(canvas)
  beginDraw('world')
  try {
    setOrigin(x, y)
    paintCalls(calls)
  } finally {
    endDraw()
    attachScreen(null)
  }
}
