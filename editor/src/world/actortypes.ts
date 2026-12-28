// The game's actors, as the world editor shows them: one per actors/<name>.ts, with what its
// header declares.
//
// The classes live in the game's code, so the editor runs it: game.js is built (on Mac), and
// imported. The declarations are read from each class (never from an instance). To draw them,
// the editor builds instances as the engine would, without the world and without `create()`
// (steps 1 to 3 of "Construction order", docs/actors.md): one per class with its declared
// defaults for the Objects panel, and one per placed actor with its map values, so a sprite
// declared per actor shows. In these, links read null, time is 0, and `use()` gives services
// built without `create()`. Each draws its own `preview()`, and its `gizmos()` over the maps: the
// editor never guesses a look from `draw()` (decisions/actors.md).

import { spriteFramesOf, type SpriteFrame } from '../../../runtime/screen'
import { checkValues, type Declaration } from '../../../runtime/values'
import { emptyWorld, importGame as importModule } from '../../../runtime/engine'
import { inPhase } from '../../../runtime/phase'
import { resetPictureServices } from '../../../runtime/services'
import { setTexts } from '../../../runtime/texts'
import type { TextsFile } from '../../../server/texts.mjs'
import { Actor, actorClasses, pictureActor, schemaOf } from '../../../runtime/world'
import { drawPreviewOn, gizmosOf, type Gizmos } from '../../../runtime/pictures'
import type { Rect } from '../bitmap'
import { fetchGameCode, isPlaying, useEngine } from '../play/play'
import { importGame, loadGameFrom } from '../play/gamedata'
import type { Project } from '../project'

/** A class's picture: `x`, `y` place its top left relative to the actor's feet. */
export interface ActorPicture {
  image: OffscreenCanvas
  x: number
  y: number
  w: number
  h: number
  /**
   * The frame of its largest sprite, relative to its feet, or null when it draws no
   * sprite: what it snaps to the grid by (see `snapActor` in world.ts).
   */
  frame: Rect | null
}

export interface ActorKind {
  /** Its file's name: what maps place it by. */
  name: string
  /** What its header declares, with its defaults (see runtime/values.ts). */
  declarations: Declaration[]
  /** For each link declared: the names of the actors it may lead to (its class, or extending it). */
  targets: Record<string, string[]>
  /** What its `preview()` draws; null when it has none, or draws nothing. */
  picture: ActorPicture | null
  /** The layer its header puts it on (see runtime/layers.ts), null for the default one. */
  layer: string | null
  /** Why it could not be built or drawn. Its stack is where in game.js it was thrown (see `mapStack` in code.ts). */
  error?: Error
  /** Its class, to draw placed ones with their own values (see `placedPicture` and `placedGizmos`). */
  type?: typeof Actor
}

export type ActorKinds =
  | { kinds: ActorKind[] }
  /** The code does not build, or throws as it runs. */
  | { error: string }
  /** No code yet. */
  | { missing: true }

/** Room drawn around an actor: its feet at (CANVAS / 2, CANVAS * 3 / 4). An actor's picture
 * is mostly above its feet. What falls outside is cut. */
const CANVAS = 256

/** What to say when `preview()` or `gizmos()` fails, thrown where it was. */
function drawError(method: 'preview' | 'gizmos', err: unknown): Error {
  const e = new Error(`${method}() ran with this actor's values and no create(): ${(err as Error)?.message ?? String(err)}. What ${method}() needs must be declared or set where its field is declared.`)
  e.stack = (err as Error)?.stack
  return e
}

/**
 * The game's actors, with their pictures, as saved (save the sprites first). Null when a game
 * is playing: the engine runs one game at a time, and this runs the game's code.
 */
export function loadActorKinds(project: Project): Promise<ActorKinds | null> {
  return useEngine(async () => {
    if (isPlaying()) return null
    const got = await fetchGameCode(project.storage)
    if ('missing' in got) return { missing: true }
    if ('error' in got) return { error: got.error }
    try {
      await loadGameFrom(project)
      await importModule(() => importGame(got.code))
      resetPictureServices()
      forgetPlaced()
      const classes = actorClasses()
      const kinds: ActorKind[] = []
      for (const [name, Type] of classes) {
        const kind: ActorKind = { name, declarations: [], targets: {}, picture: null, layer: null, type: Type }
        try {
          kind.declarations = [...schemaOf(Type).declarations]
          kind.layer = schemaOf(Type).layer
          for (const d of kind.declarations) {
            if (d.kind !== 'link') continue
            kind.targets[d.name] = [...classes].filter(([, c]) => c === d.target || c.prototype instanceof d.target!).map(([n]) => n).sort()
          }
          kind.picture = pictureOf(Type, {}, null)
        } catch (err) {
          kind.error = drawError('preview', err)
        }
        kinds.push(kind)
      }
      return { kinds: kinds.sort((a, b) => a.name.localeCompare(b.name)) }
    } catch (err) {
      return { error: (err as Error).message ?? String(err) }
    } finally {
      // Nothing of the game stays in the world.
      emptyWorld()
    }
  })
}

/** The pictures of placed actors with their own values, by kind and values: drawn once each. */
const placedPictures = new Map<string, ActorPicture | null | Error>()
/** The gizmos of placed actors, by kind and values: drawn once each. */
const gizmos = new Map<string, Gizmos | Error>()

/** What placed actors draw is drawn again when next asked for. */
function forgetPlaced() {
  placedPictures.clear()
  gizmos.clear()
}

const keyOf = (kind: ActorKind, values: Record<string, unknown>) => `${kind.name}\u0000${JSON.stringify(values)}`

/**
 * The picture of a placed actor with the values its map sets: the class's picture when it sets
 * none, else built with them once (and kept until the code runs again). An Error when its
 * `preview()` (or a value) fails with them. Never while a game plays (the engine is the game's).
 */
export function placedPicture(kind: ActorKind, values: Record<string, unknown>, id?: string): ActorPicture | null | Error {
  if (!kind.type || Object.keys(values).length === 0) return kind.error ?? kind.picture
  const key = keyOf(kind, values)
  const known = placedPictures.get(key)
  if (known !== undefined) return known
  if (isPlaying()) return kind.picture
  let p: ActorPicture | null | Error
  let checked: Record<string, unknown> | null = null
  try {
    checked = checkValues(values, schemaOf(kind.type), 'the map', kind.name)
    p = pictureOf(kind.type, checked, id ?? null)
  } catch (err) {
    // A value the map may not set says so by itself; `draw()` never ran.
    p = checked ? drawError('preview', err) : (err as Error)
  }
  placedPictures.set(key, p)
  return p
}

/**
 * What a placed actor's `gizmos()` draws with the values its map sets, recorded once as its
 * picture is; null when it has none. An Error when it fails with them. A value the map may not
 * set is the picture's to say.
 */
export function placedGizmos(kind: ActorKind, values: Record<string, unknown>, id?: string): Gizmos | null | Error {
  const Type = kind.type
  if (!Type?.prototype.gizmos) return null
  const key = keyOf(kind, values)
  const known = gizmos.get(key)
  if (known) return known
  if (isPlaying()) return null
  let checked: Record<string, unknown>
  try {
    checked = checkValues(values, schemaOf(Type), 'the map', kind.name)
  } catch {
    return null
  }
  let g: Gizmos | Error
  try {
    g = inPhase('picture', () => gizmosOf(pictureActor(Type, checked, id ?? null)))
  } catch (err) {
    g = drawError('gizmos', err)
  }
  gizmos.set(key, g)
  return g
}

/**
 * The texts the placed actors are drawn with from now on, as the Texts page has them (one just made
 * is not in the files yet). False while a game plays: the engine is the game's.
 */
export function pictureTexts(texts: TextsFile): boolean {
  if (isPlaying()) return false
  setTexts(texts)
  forgetPlaced()
  return true
}

/** Builds an actor out of the world (in the picture phase), draws it by itself and keeps the pixels it drew. */
function pictureOf(Type: typeof Actor, values: Record<string, unknown>, id: string | null): ActorPicture | null {
  const feetX = CANVAS / 2
  const feetY = (CANVAS * 3) / 4
  const canvas = new OffscreenCanvas(CANVAS, CANVAS)
  const frames = inPhase('picture', () => {
    const actor = pictureActor(Type, values, id)
    return spriteFramesOf(() => drawPreviewOn(actor, canvas, feetX, feetY))
  })
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, CANVAS, CANVAS)
  let x0 = CANVAS, y0 = CANVAS, x1 = -1, y1 = -1
  for (let y = 0; y < CANVAS; y++) {
    for (let x = 0; x < CANVAS; x++) {
      if (data[(y * CANVAS + x) * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  if (x1 < 0) return null
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const image = new OffscreenCanvas(w, h)
  image.getContext('2d')!.drawImage(canvas, x0, y0, w, h, 0, 0, w, h)
  return { image, x: x0 - feetX, y: y0 - feetY, w, h, frame: bodyOf(frames) }
}

/**
 * The frame an actor snaps by: its largest sprite's (the first drawn, of the same size).
 * The body is the largest part; a hat or a sword drawn half a tile aside must not move it
 * off its cell, which the frame around every part would.
 */
export function bodyOf(frames: readonly SpriteFrame[]): Rect | null {
  let best: SpriteFrame | null = null
  for (const f of frames) if (!best || f.width * f.height > best.width * best.height) best = f
  return best && { x: best.x, y: best.y, w: best.width, h: best.height }
}

/** A class's picture in a list row: its pixels whole, as large as fit in 32 × 32 (at least 1×). */
export function actorThumb(p: ActorPicture | null, size = 32): HTMLCanvasElement {
  const thumb = document.createElement('canvas')
  thumb.className = 'thumb'
  const dpr = window.devicePixelRatio || 1
  // In whole pixels while it fits, else shrunk to fit.
  const fit = p ? size / Math.max(p.w, p.h) : 1
  const scale = fit >= 1 ? Math.floor(fit) : fit
  thumb.width = Math.round(size * dpr)
  thumb.height = Math.round(size * dpr)
  thumb.style.width = `${size}px`
  thumb.style.height = `${size}px`
  if (p) {
    const ctx = thumb.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    const w = p.w * scale * dpr
    const h = p.h * scale * dpr
    ctx.drawImage(p.image, Math.round((thumb.width - w) / 2), Math.round((thumb.height - h) / 2), w, h)
  }
  return thumb
}
