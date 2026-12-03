// Draws the world in its canvas: every map at its place, at the same scale, with its tiles
// (taken from the tilesets on the board, as they are now), the tile grid, the actors placed
// on the maps (drawn by the game's own code, see actortypes.ts) and the sprites placed on
// them, among the actors by y, the block of tiles, the sprite or the actor about to be placed, the frame of one screen of the game, and the links: an arrow
// from an actor to where its place variable leads (see `Link` in world.ts).

import { TILESET_COLUMNS, codeIndex, codeTileset, codeTurn } from '../../runtime/maps'
import { drawTurned } from '../../runtime/screen'
import type { Bitmap } from './bitmap'
import { toImageData } from './png'
import type { ActorPicture } from './actortypes'
import type { Placement } from './map'
import { Viewport, isLight } from './viewport'
import type { GameMap } from './map'
import type { Point } from './bitmap'
import type { Link, PlacedActor, PlacedSprite, World } from './world'

const ON_DARK = { outline: 'rgba(255, 255, 255, 0.16)', active: 'rgba(255, 255, 255, 0.5)', grid: 'rgba(255, 255, 255, 0.07)', empty: 'rgba(255, 255, 255, 0.04)', cursor: '#ffffff', handle: 'rgba(255, 255, 255, 0.35)' }
const ON_LIGHT = { outline: 'rgba(0, 0, 0, 0.18)', active: 'rgba(0, 0, 0, 0.5)', grid: 'rgba(0, 0, 0, 0.09)', empty: 'rgba(0, 0, 0, 0.05)', cursor: '#000000', handle: 'rgba(0, 0, 0, 0.35)' }
const DANGER = '#e0566b'
/** What is selected, on the maps as in the panel's list: the editor's accent. */
const SELECTED = '#41a6f6'
/** How far from a link's handle a press still grabs it, in CSS pixels. */
const LINK_REACH = 9

export class WorldView extends Viewport {
  /** Tileset pixels, ready to draw (dropped when a tileset changes: see `invalidate`). */
  private cache = new WeakMap<Bitmap, HTMLCanvasElement>()

  constructor(
    canvas: HTMLCanvasElement,
    private readonly world: World,
    /** A tileset's pixels, by its name (without "tiles/"), as drawn on the board now. */
    private readonly tileset: (name: string) => Bitmap | null,
    /** The board color (the game's, else the editor's). */
    private readonly background: () => string,
    /** An actor's picture; null when it draws nothing, undefined when the game has no
     * such actor (or its code could not be run). */
    private readonly picture: (actor: string, placement?: Placement) => ActorPicture | null | undefined | Error,
    /** A sprite's first frame, by its name, as drawn on the board now; null when the game
     * has none. */
    private readonly spriteBitmap: (name: string) => Bitmap | null,
  ) {
    super(canvas, world)
    this.zoomRaw = 2
  }

  get boardColor() {
    return this.background()
  }

  /** Forgets tileset images (a tileset was drawn on). */
  invalidate() {
    this.cache = new WeakMap()
    this.requestRender()
  }

  /** A tileset's pixels as a canvas, kept while they do not change. */
  sheet(name: string): HTMLCanvasElement | null {
    return this.canvasOf(this.tileset(name))
  }

  /** Pixels as a canvas, kept while they do not change (see `invalidate`). */
  private canvasOf(bmp: Bitmap | null): HTMLCanvasElement | null {
    if (!bmp) return null
    let c = this.cache.get(bmp)
    if (!c) {
      c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      c.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
      this.cache.set(bmp, c)
    }
    return c
  }

  protected render() {
    const { ctx, canvas, world } = this
    const dpr = this.dpr
    const z = this.zoom
    const t = world.tileSize
    const tz = t * z
    const lw = Math.max(1, Math.round(dpr))
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = false
    const bg = this.boardColor
    const ink = isLight(bg) ? ON_LIGHT : ON_DARK
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    const tool = world.tool
    const tab = world.tab
    const painting = world.painting
    const hv = world.hover
    const under = hv ? world.hitTest(hv) : null
    const resizable = world.resizable()
    // What a press would take with Select: an actor or a sprite.
    const thing = hv && tool === 'select' && !world.dragging ? world.thingAt(hv) : null
    canvas.classList.toggle('tool-draw', tool !== 'select' && tool !== 'map')
    canvas.classList.toggle('on-active', under !== null)
    // The Map tool grabs any map.
    canvas.classList.toggle('on-map', under !== null && tool === 'map')
    const corner = resizable.length ? (world.resizeCorner ?? this.hoverHandle?.corner ?? null) : null
    canvas.classList.toggle('resize-nwse', corner === 'nw' || corner === 'se')
    canvas.classList.toggle('resize-nesw', corner === 'ne' || corner === 'sw')

    const visible = world.drawOrder().flatMap((name) => {
      const r = world.rectOf(name)!
      const x = this.ox + r.x * z
      const y = this.oy + r.y * z
      const w = r.w * z
      const h = r.h * z
      if (x > canvas.width || y > canvas.height || x + w < 0 || y + h < 0) return []
      return [{ name, map: world.maps.get(name)!, x, y, w, h }]
    })

    // A link's handle is grabbed this far around it, whatever the zoom.
    world.handleReach = (LINK_REACH * dpr) / z
    const blocked = world.placeBlocked
    for (const { name, map, x, y, w, h } of visible) {
      // Empty cells show a faint fill, so a map's extent reads even before it has tiles.
      ctx.fillStyle = bg
      ctx.fillRect(x, y, w, h)
      ctx.fillStyle = ink.empty
      ctx.fillRect(x, y, w, h)

      this.drawTiles(map, x, y, false)

      if (tz >= 8 * dpr) {
        ctx.fillStyle = ink.grid
        for (let i = 1; i < map.width; i++) ctx.fillRect(Math.round(x + i * tz), y, lw, h)
        for (let i = 1; i < map.height; i++) ctx.fillRect(x, Math.round(y + i * tz), w, lw)
      }

      const isActive = name === world.active
      ctx.strokeStyle = isActive && blocked ? DANGER : name === world.selectedMap ? SELECTED : isActive ? ink.active : ink.outline
      ctx.lineWidth = lw
      ctx.strokeRect(x - lw / 2, y - lw / 2, w + lw, h + lw)
    }

    // The actors and the placed sprites, from the back to the front, as the game draws them:
    // by y, a sprite behind an actor at the same y. Painting, they fade: they are there, but
    // out of the way.
    // Only those on screen: the index finds them without going through every actor.
    const seen = { x: -this.ox / z, y: -this.oy / z, w: canvas.width / z, h: canvas.height / z }
    const actors = world.actorsIn(seen)
    const sprites = world.spritesIn(seen)
    ctx.globalAlpha = painting ? 0.4 : 1
    for (let i = 0, j = 0; i < actors.length || j < sprites.length; ) {
      if (j < sprites.length && (i === actors.length || sprites[j].y <= actors[i].y)) this.drawSprite(sprites[j++])
      else {
        const t: PlacedActor = actors[i++]
        this.drawActor(t.placement.actor, t.x, t.y, ink, t.placement)
      }
    }
    ctx.globalAlpha = 1
    // The tiles drawn above the actors, over them, as in the game.
    for (const { map, x, y } of visible) this.drawTiles(map, x, y, true)
    for (const t of world.selection) {
      const p = world.placed(t)
      if (p) this.outline(world.actorRect(p), SELECTED)
    }
    for (const s of world.spriteSelection) {
      const p = world.placedSprite(s)
      if (p) this.outline(world.spriteRect(p), SELECTED)
    }
    const box = world.selectBox
    if (box) {
      ctx.fillStyle = 'rgba(65, 166, 246, 0.12)'
      ctx.fillRect(this.ox + box.x * z, this.oy + box.y * z, box.w * z, box.h * z)
      ctx.strokeStyle = SELECTED
      ctx.lineWidth = lw
      ctx.strokeRect(Math.round(this.ox + box.x * z) + lw / 2, Math.round(this.oy + box.y * z) + lw / 2, Math.round(box.w * z), Math.round(box.h * z))
    }

    // What a press would take: with Select or the eyedropper, the thing in front; with the
    // pencil or the eraser, the actor or sprite of the tab (the pencil drags it, the eraser
    // removes it); with the Map tool, only the map. The pencil elsewhere shows what it would put down.
    if (hv && !world.dragging && !world.linking) {
      const hit = tool === 'select' ? thing
        : tool === 'map' ? null
        : tool === 'picker' ? (painting ? null : world.thingAt(hv))
        : tab === 'objects' ? world.thingAt(hv)
        : null
      const selected = hit && (hit.actor ? world.selection.has(hit.actor) : world.spriteSelection.has(hit.sprite!))
      if (hit && !selected) {
        const r = hit.actor ? world.actorRect(world.placed(hit.actor)!) : world.spriteRect(world.placedSprite(hit.sprite!)!)
        this.outline(r, ink.cursor)
      } else if (!hit && tool === 'pencil' && tab === 'objects' && world.placing) {
        const at = world.placeAt(world.placing, hv)
        if (world.mapForActor(at)) {
          ctx.globalAlpha = 0.6
          this.drawActor(world.placing, at.x, at.y, ink)
          ctx.globalAlpha = 1
        }
      } else if (!hit && tool === 'pencil' && tab === 'objects' && world.sprite) {
        const at = world.placeSpriteAt(world.sprite, hv)
        if (world.mapForSprite(at)) {
          ctx.globalAlpha = 0.6
          this.drawSprite({ placement: { sprite: world.sprite, ...at, turn: world.spriteTurn }, map: '', ...at })
          ctx.globalAlpha = 1
        }
      }
    }

    // The block about to be stamped, under the pointer.
    const onTiles = painting || (tool === 'picker' && !(hv && world.thingAt(hv)))
    if (painting && hv && under && tool === 'pencil' && world.brush) {
      const sheet = this.sheet(world.brush.tileset)
      const map = world.maps.get(under)!
      const c = world.cellOf(hv)
      if (sheet) {
        ctx.globalAlpha = 0.7
        for (const [cell, tile] of world.stampAt(c)) {
          if (cell.x < map.x || cell.y < map.y || cell.x >= map.x + map.width || cell.y >= map.y + map.height) continue
          drawTurned(ctx, sheet, tile.col * t, tile.row * t, t, t, this.ox + cell.x * tz, this.oy + cell.y * tz, tz, tz, tile.turn ?? 0)
        }
        ctx.globalAlpha = 1
      }
      const b = world.brushSize
      ctx.strokeStyle = ink.cursor
      ctx.lineWidth = lw
      ctx.strokeRect(this.ox + c.x * tz + lw / 2, this.oy + c.y * tz + lw / 2, b.w * tz - lw, b.h * tz - lw)
    } else if (onTiles && hv && under && (tool === 'eraser' || tool === 'picker')) {
      const c = world.cellOf(hv)
      ctx.strokeStyle = ink.cursor
      ctx.lineWidth = lw
      ctx.strokeRect(this.ox + c.x * tz + lw / 2, this.oy + c.y * tz + lw / 2, tz - lw, tz - lw)
    }

    // One screen of the game around the pointer, kept inside the map as the camera is.
    if (hv && under && painting) {
      const r = world.rectOf(under)!
      const sw = world.screen.columns * world.tileSize
      const sh = world.screen.rows * world.tileSize
      const sx = Math.max(r.x, Math.min(hv.x - sw / 2, r.x + r.w - sw))
      const sy = Math.max(r.y, Math.min(hv.y - sh / 2, r.y + r.h - sh))
      const dash = 4 * dpr
      ctx.lineWidth = lw
      ctx.setLineDash([dash, dash])
      ctx.strokeStyle = ink.active
      ctx.strokeRect(Math.round(this.ox + sx * z) + lw / 2, Math.round(this.oy + sy * z) + lw / 2, sw * z - lw, sh * z - lw)
      ctx.setLineDash([])
    }

    this.drawLinks(ink)

    if (resizable.length) this.drawHandles(resizable, world.selectedMap, world.resizeCorner, ink)
  }

  /**
   * The links: the selected actors' arrows, bright, and with the Links toggle every other
   * one, faint; the handles to drag them by; and, while one is being set, the arrow to where
   * it would lead, following the pointer.
   */
  private drawLinks(ink: typeof ON_DARK) {
    const { world, canvas } = this
    const linking = world.linking
    const setting = new Set(linking?.placements ?? [])
    canvas.classList.toggle('linking', !!linking)
    const hv = world.hover
    const grab = !linking && hv ? world.linkHandleAt(hv) : null
    canvas.classList.toggle('on-link', !!grab)
    for (const link of world.links()) {
      // The one being set is drawn to the pointer instead.
      if (setting.has(link.from.placement) && link.name === linking?.name) continue
      const selected = world.selection.has(link.from.placement)
      this.drawLink(link, selected, ink)
    }
    for (const h of world.linkHandles()) {
      if (h.set || (setting.has(h.placement) && h.name === linking?.name)) continue
      this.drawRing(h.at, SELECTED, h === grab || (grab?.placement === h.placement && grab.name === h.name), true)
    }
    if (!linking || !hv) return
    const drop = world.linkDrop(hv, linking.placements)
    if (drop?.onto) {
      const p = world.placed(drop.onto)
      if (p) this.outline(world.actorRect(p), SELECTED)
    }
    for (const t of linking.placements) {
      const p = world.placed(t)
      if (!p) continue
      const r = world.actorRect(p)
      this.drawArrow({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, drop?.at ?? hv, drop ? SELECTED : DANGER, true, 1)
    }
  }

  /** A link's arrow, from the middle of its actor to where it leads, in world pixels. */
  private drawLink(link: Link, selected: boolean, ink: typeof ON_DARK) {
    if (!link.to) return
    const r = this.world.actorRect(link.from)
    const from = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    const color = link.broken ? DANGER : selected ? SELECTED : ink.active
    this.drawArrow(from, link.to, color, selected, selected ? 1 : 0.6)
  }

  /**
   * An arrow between two points of the world: a curve bending to its left, so that two
   * doors leading to each other show two arrows side by side, and a ring where it lands (the
   * feet of who goes there). Only drawn when it may cross the screen.
   */
  private drawArrow(a: Point, b: Point, color: string, strong: boolean, alpha: number) {
    const { ctx, canvas } = this
    const z = this.zoom
    const dpr = this.dpr
    const ax = this.ox + a.x * z
    const ay = this.oy + a.y * z
    const bx = this.ox + b.x * z
    const by = this.oy + b.y * z
    const len = Math.hypot(bx - ax, by - ay)
    const bend = Math.min(len * 0.2, 80 * dpr)
    // The control point, to the left of the way from a to b.
    const cx = (ax + bx) / 2 + (len ? ((by - ay) / len) * bend : 0)
    const cy = (ay + by) / 2 - (len ? ((bx - ax) / len) * bend : 0)
    const pad = bend + 20 * dpr
    if (Math.max(ax, bx) < -pad || Math.min(ax, bx) > canvas.width + pad || Math.max(ay, by) < -pad || Math.min(ay, by) > canvas.height + pad) return
    const ring = 4 * dpr
    const lw = Math.max(1, Math.round(dpr * (strong ? 2 : 1)))
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = lw
    ctx.lineCap = 'round'
    // The curve stops at the ring; its head points along the curve's end.
    let ex = bx - cx
    let ey = by - cy
    const el = Math.hypot(ex, ey) || 1
    ex /= el
    ey /= el
    const tipX = bx - ex * ring
    const tipY = by - ey * ring
    if (len > ring * 2) {
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.quadraticCurveTo(cx, cy, tipX, tipY)
      ctx.stroke()
      const head = 6 * dpr
      ctx.beginPath()
      ctx.moveTo(tipX, tipY)
      ctx.lineTo(tipX - ex * head - ey * head * 0.6, tipY - ey * head + ex * head * 0.6)
      ctx.lineTo(tipX - ex * head + ey * head * 0.6, tipY - ey * head - ex * head * 0.6)
      ctx.closePath()
      ctx.fill()
    }
    ctx.beginPath()
    ctx.arc(bx, by, ring, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  /** A handle: a ring to grab, filled when the pointer is on it; `plus` for a link to make. */
  private drawRing(at: Point, color: string, hot: boolean, plus: boolean) {
    const { ctx, dpr } = this
    const z = this.zoom
    const x = this.ox + at.x * z
    const y = this.oy + at.y * z
    const r = 5 * dpr
    const lw = Math.max(1, Math.round(dpr * 1.5))
    ctx.save()
    ctx.lineWidth = lw
    ctx.fillStyle = hot ? color : this.boardColor
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    if (plus) {
      ctx.strokeStyle = hot ? this.boardColor : color
      ctx.beginPath()
      ctx.moveTo(x - r / 2, y)
      ctx.lineTo(x + r / 2, y)
      ctx.moveTo(x, y - r / 2)
      ctx.lineTo(x, y + r / 2)
      ctx.stroke()
    }
    ctx.restore()
  }

  /**
   * Draws the tiles of a map on screen, its top left at (x, y) on the canvas: those under the
   * actors, or with `above`, those over them (see runtime/maps.ts). The board color goes
   * under each tile, so its empty pixels show as in the game, not the empty cells' fill.
   */
  private drawTiles(map: GameMap, x: number, y: number, above: boolean) {
    const { ctx, canvas, world } = this
    const t = world.tileSize
    const tz = t * this.zoom
    const aboves = map.tilesets.map((name) => world.aboveTiles(name))
    if (above && !aboves.some((a) => a?.size)) return
    // Only the cells on screen.
    const c0 = Math.max(0, Math.floor(-x / tz))
    const r0 = Math.max(0, Math.floor(-y / tz))
    const c1 = Math.min(map.width - 1, Math.floor((canvas.width - x) / tz))
    const r1 = Math.min(map.height - 1, Math.floor((canvas.height - y) / tz))
    const sheets = map.tilesets.map((name) => this.sheet(name))
    ctx.fillStyle = this.boardColor
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        const code = map.cells[row * map.width + col]
        const sheet = code ? sheets[codeTileset(code)] : null
        if (!sheet) continue
        const i = codeIndex(code)
        if ((aboves[codeTileset(code)]?.has(i) ?? false) !== above) continue
        ctx.fillRect(x + col * tz, y + row * tz, tz, tz)
        drawTurned(ctx, sheet, (i % TILESET_COLUMNS) * t, Math.floor(i / TILESET_COLUMNS) * t, t, t, x + col * tz, y + row * tz, tz, tz, codeTurn(code))
      }
    }
  }

  /**
   * Draws an actor with its feet at (x, y), in world pixels: its picture, or a dashed frame
   * when it draws nothing, or a red one when the game has no such actor.
   */
  private drawActor(actor: string, x: number, y: number, ink: typeof ON_DARK, placement?: Placement) {
    const { ctx, world } = this
    const z = this.zoom
    const lw = Math.max(1, Math.round(this.dpr))
    const p = this.picture(actor, placement)
    // A placed actor drawn with its own values has its own picture: drawn where it falls.
    const b = p && !(p instanceof Error) && placement && Object.keys(placement.values).length ? p : world.boundsOf(actor)
    const left = Math.round(this.ox + (x + b.x) * z)
    const top = Math.round(this.oy + (y + b.y) * z)
    const w = Math.round(b.w * z)
    const h = Math.round(b.h * z)
    if (p && !(p instanceof Error)) {
      ctx.drawImage(p.image, left, top, w, h)
      return
    }
    // A red frame: no such actor, or its draw() fails with these values (its card says why).
    ctx.strokeStyle = p === undefined || p instanceof Error ? DANGER : ink.active
    ctx.lineWidth = lw
    ctx.setLineDash([3 * lw, 3 * lw])
    ctx.strokeRect(left + lw / 2, top + lw / 2, w - lw, h - lw)
    ctx.setLineDash([])
  }

  /** Draws a placed sprite at its place, turned: its first frame, or a red frame when the
   * game has no such sprite. */
  private drawSprite(p: PlacedSprite) {
    const { ctx } = this
    const z = this.zoom
    const r = this.world.spriteRect(p)
    const left = Math.round(this.ox + r.x * z)
    const top = Math.round(this.oy + r.y * z)
    const image = this.canvasOf(this.spriteBitmap(p.placement.sprite))
    if (image) {
      // Turned inside the rectangle it is given, around its middle: the picture's own size,
      // centered on the turned frame (as the game draws it, see `drawPlacedSprite`).
      const w = Math.round(r.w * z)
      const h = Math.round(r.h * z)
      const iw = image.width * z
      const ih = image.height * z
      drawTurned(ctx, image, 0, 0, image.width, image.height, left + (w - iw) / 2, top + (h - ih) / 2, iw, ih, p.placement.turn ?? 0)
      return
    }
    const lw = Math.max(1, Math.round(this.dpr))
    ctx.strokeStyle = DANGER
    ctx.lineWidth = lw
    ctx.setLineDash([3 * lw, 3 * lw])
    ctx.strokeRect(left + lw / 2, top + lw / 2, Math.round(r.w * z) - lw, Math.round(r.h * z) - lw)
    ctx.setLineDash([])
  }

  /** A frame just around a rectangle of the world. */
  private outline(r: { x: number; y: number; w: number; h: number }, color: string) {
    const { ctx } = this
    const z = this.zoom
    const lw = Math.max(1, Math.round(this.dpr))
    const left = Math.round(this.ox + r.x * z)
    const top = Math.round(this.oy + r.y * z)
    ctx.strokeStyle = color
    ctx.lineWidth = lw
    ctx.strokeRect(left - lw * 1.5, top - lw * 1.5, Math.round(r.w * z) + lw * 3, Math.round(r.h * z) + lw * 3)
  }
}
