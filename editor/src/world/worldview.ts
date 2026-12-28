// Draws the world in its canvas: every map at its place, at the same scale, with its tiles
// (taken from the tilesets on the board, as they are now), the tile grid, the actors placed
// on the maps (drawn by the game's own code, see actortypes.ts), their gizmos over them, and the sprites placed on
// them, among the actors by y, the block of tiles, the sprite or the actor about to be placed, the frame of one screen of the game, and the links: an arrow
// from an actor to where its place variable leads (see `Link` in world.ts).

import { AUTO, TILE_STRIDE, codeAnimation, codeIndex, codeTileset, codeTurn } from '../../../runtime/tilecodes'
import { eachDualPart, linesMask, linesPiece } from '../../../runtime/autotiles'
import { drawTurned } from '../../../runtime/canvas'
import { paintCallsOn, type Gizmos } from '../../../runtime/pictures'
import type { Bitmap } from '../bitmap'
import { toImageData } from '../png'
import type { ActorPicture } from './actortypes'
import type { Placement } from '../map'
import { Viewport, isLight } from '../viewport'
import type { GameMap } from '../map'
import type { Point } from '../bitmap'
import type { Link, PlacedActor, PlacedSprite, World } from './world'

const ON_DARK = { outline: 'rgba(255, 255, 255, 0.16)', active: 'rgba(255, 255, 255, 0.5)', grid: 'rgba(255, 255, 255, 0.07)', empty: 'rgba(255, 255, 255, 0.04)', cursor: '#ffffff', handle: 'rgba(255, 255, 255, 0.35)' }
const ON_LIGHT = { outline: 'rgba(0, 0, 0, 0.18)', active: 'rgba(0, 0, 0, 0.5)', grid: 'rgba(0, 0, 0, 0.09)', empty: 'rgba(0, 0, 0, 0.05)', cursor: '#000000', handle: 'rgba(0, 0, 0, 0.35)' }
const DANGER = '#e0566b'
/** What is selected, on the maps as in the panel's list: the editor's accent. */
const SELECTED = '#41a6f6'
/** How far from a link's handle a press still grabs it, in CSS pixels. */
const LINK_REACH = 9
/** The size of a tile on the screen from which a dashed frame has its actor's name, in CSS pixels. */
const NAME_FROM = 24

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
    /** An actor's picture; null when it has no `preview()` or draws nothing, undefined when the
     * game has no such actor (or its code could not be run), an Error when its `preview()` fails. */
    private readonly picture: (actor: string, placement?: Placement) => ActorPicture | null | undefined | Error,
    /** A sprite's first frame, by its name, as drawn on the board now; null when the game
     * has none. */
    private readonly spriteBitmap: (name: string) => Bitmap | null,
    /** What a placed actor's `gizmos()` draws; null when it has none, an Error when it fails. */
    private readonly gizmos: (placement: Placement) => Gizmos | null | Error,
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

  /** The last picture showed an animation: it is drawn again soon, to play (see `drawTiles`). */
  private animated = false
  private replay = 0

  /** Draws again in a moment while animations are on screen, as long as the page shows. */
  private playOn() {
    if (!this.animated || this.replay || !this.canvas.isConnected || this.canvas.offsetParent === null) return
    this.replay = window.setTimeout(() => {
      this.replay = 0
      this.requestRender()
    }, 1000 / 30)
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
    this.animated = false
    this.draw()
    this.playOn()
  }

  private draw() {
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
    const mode = world.mode
    const painting = world.painting
    const hv = world.hover
    const under = hv ? world.hitTest(hv) : null
    const resizable = world.resizable()
    // What a press would take with Select: an actor or a sprite.
    const thing = hv && tool === 'select' && !world.dragging ? world.thingAt(hv) : null
    canvas.classList.toggle('tool-draw', tool !== null && tool !== 'select')
    canvas.classList.toggle('on-active', under !== null)
    // In the Maps mode, any map is grabbed.
    canvas.classList.toggle('on-map', under !== null && mode === 'maps')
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
    for (const { x, y, w, h } of visible) {
      // Empty cells show a faint fill, so a map's extent reads even before it has tiles.
      ctx.fillStyle = bg
      ctx.fillRect(x, y, w, h)
      ctx.fillStyle = ink.empty
      ctx.fillRect(x, y, w, h)
    }

    // Each layer from the bottom, as the game draws it (see runtime/layers.ts): its tiles, then
    // its actors and placed sprites by y, a sprite behind an actor at the same y. Painting, the
    // actors and sprites fade: they are there, but out of the way. With the eraser on a layer,
    // the other layers fade too: what it would take away is what shows.
    // Only those on screen: the index finds them without going through every actor.
    const seen = { x: -this.ox / z, y: -this.oy / z, w: canvas.width / z, h: canvas.height / z }
    type Thing = { layer: number; y: number; sprite: boolean; draw: () => void }
    const things: Thing[] = [
      ...world.actorsIn(seen).map((t: PlacedActor) => ({ layer: world.actorLayer(t.placement.actor), y: t.y, sprite: false, draw: () => this.drawActor(t.placement.actor, t.x, t.y, ink, t.placement) })),
      ...world.spritesIn(seen).map((p) => ({ layer: world.spriteLayer(p.placement.sprite), y: p.y, sprite: true, draw: () => this.drawSprite(p) })),
    ].sort((a, b) => a.layer - b.layer || a.y - b.y || Number(b.sprite) - Number(a.sprite))
    const erasing = painting && tool === 'eraser' && world.eraseLayer !== null ? world.eraseLayer : null
    let next = 0
    for (let layer = 0; layer < world.layers.length; layer++) {
      const faded = erasing !== null && layer !== erasing
      ctx.globalAlpha = faded ? 0.25 : 1
      for (const { map, x, y } of visible) this.drawTiles(map, x, y, layer)
      ctx.globalAlpha = 1
      if (layer === world.defaultLayer && tz >= 4 * dpr) {
        ctx.fillStyle = ink.grid
        for (const { map, x, y, w, h } of visible) {
          for (let i = 1; i < map.width; i++) ctx.fillRect(Math.round(x + i * tz), y, lw, h)
          for (let i = 1; i < map.height; i++) ctx.fillRect(x, Math.round(y + i * tz), w, lw)
        }
      }
      ctx.globalAlpha = painting ? (faded ? 0.15 : 0.4) : 1
      for (; next < things.length && things[next].layer <= layer; next++) things[next].draw()
      ctx.globalAlpha = 1
    }

    // As with the links: painting, they would be in the way.
    if (world.showGizmos && !painting) this.drawGizmos()

    for (const { name, x, y, w, h } of visible) {
      const isActive = name === world.active
      ctx.strokeStyle = isActive && blocked ? DANGER : name === world.selectedMap ? SELECTED : isActive ? ink.active : ink.outline
      ctx.lineWidth = lw
      ctx.strokeRect(x - lw / 2, y - lw / 2, w + lw, h + lw)
    }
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
    // pencil or the eraser in the Objects mode, too (the pencil drags it, the eraser removes it);
    // in the Maps mode, only the map. The pencil elsewhere shows what it would put down.
    if (hv && !world.dragging && !world.linking) {
      const hit = tool === 'select' ? thing
        : tool === 'picker' ? (painting ? null : world.thingAt(hv))
        : mode === 'objects' && (tool === 'pencil' || tool === 'eraser') ? world.thingAt(hv)
        : null
      const selected = hit && (hit.actor ? world.selection.has(hit.actor) : world.spriteSelection.has(hit.sprite!))
      if (hit && !selected) {
        const r = hit.actor ? world.actorRect(world.placed(hit.actor)!) : world.spriteRect(world.placedSprite(hit.sprite!)!)
        this.outline(r, ink.cursor)
      } else if (!hit && tool === 'pencil' && mode === 'objects' && world.placing) {
        const at = world.placeAt(world.placing, hv)
        if (world.mapForActor(at)) {
          ctx.globalAlpha = 0.6
          this.drawActor(world.placing, at.x, at.y, ink)
          ctx.globalAlpha = 1
        }
      } else if (!hit && tool === 'pencil' && mode === 'objects' && world.sprite) {
        const at = world.placeSpriteAt(world.sprite, hv)
        if (world.mapForSprite(at)) {
          ctx.globalAlpha = 0.6
          this.drawSprite({ placement: { sprite: world.sprite, ...at, turn: world.spriteTurn }, map: '', ...at })
          ctx.globalAlpha = 1
        }
      }
    }

    // The block about to be stamped, under the pointer.
    const paintRect = world.paintRect
    if (painting && hv && under && tool === 'pencil' && world.brush) {
      const sheet = this.sheet(world.brush.tileset)
      const map = world.maps.get(under)!
      const c = world.cellOf(hv)
      if (sheet) {
        ctx.globalAlpha = 0.7
        for (const [cell, tile] of world.stampAt(c)) {
          if (cell.x < map.x || cell.y < map.y || cell.x >= map.x + map.width || cell.y >= map.y + map.height) continue
          // An autotile shows as the maps under it, drawn as if it were there (see `autoPreview`).
          const at = tile.auto ? null : tile.anim !== undefined ? this.animationTile(tile.tileset, tile.anim) : { column: tile.col, row: tile.row }
          if (at) drawTurned(ctx, sheet, at.column * t, at.row * t, t, t, this.ox + cell.x * tz, this.oy + cell.y * tz, tz, tz, tile.turn ?? 0)
        }
        ctx.globalAlpha = 1
      }
      const b = world.brushSize
      ctx.strokeStyle = ink.cursor
      ctx.lineWidth = lw
      ctx.strokeRect(this.ox + c.x * tz + lw / 2, this.oy + c.y * tz + lw / 2, b.w * tz - lw, b.h * tz - lw)
    } else if (paintRect) {
      // The rectangle being dragged: its tiles are already on the map, its edge shows here.
      const r = paintRect
      ctx.strokeStyle = ink.cursor
      ctx.lineWidth = lw
      ctx.strokeRect(this.ox + r.x * tz + lw / 2, this.oy + r.y * tz + lw / 2, r.w * tz - lw, r.h * tz - lw)
    } else if (painting && hv && under && (tool === 'eraser' || tool === 'picker' || tool === 'fill' || tool === 'rect')) {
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
   * Draws the tiles of one layer of a map on screen, its top left at (x, y) on the canvas (see
   * runtime/layers.ts). The board color goes under each tile of the bottom layer, so its empty
   * pixels show as in the game, not the empty cells' fill.
   */
  private drawTiles(map: GameMap, x: number, y: number, layer: number) {
    const { ctx, canvas, world } = this
    const t = world.tileSize
    const tz = t * this.zoom
    // Only the cells on screen.
    const c0 = Math.max(0, Math.floor(-x / tz))
    const r0 = Math.max(0, Math.floor(-y / tz))
    const c1 = Math.min(map.width - 1, Math.floor((canvas.width - x) / tz))
    const r1 = Math.min(map.height - 1, Math.floor((canvas.height - y) / tz))
    if (c0 > c1 || r0 > r1) return
    const sheets = map.tilesets.map((name) => this.sheet(name))
    // An autotile with frames plays them: drawn again in a moment.
    if (map.tilesets.some((name) => world.tilesetFrames(name) > 1)) this.animated = true
    const preview = world.autoPreview
    const previewHere = preview && preview.map === map.name ? preview : null
    // The Dual grid autotiles of the layer first, under its other tiles (see runtime/autotiles.ts).
    const duals = new Set(map.tilesets.filter((name) => world.tilesetFormat(name) === 'dual'))
    if (previewHere && world.tilesetFormat(previewHere.tileset) === 'dual') duals.add(previewHere.tileset)
    for (const name of duals) if (world.tileLayer(name, 0, 0) === layer) this.drawDual(map, name, x, y, c0, r0, c1, r1)
    ctx.fillStyle = this.boardColor
    for (const plane of map.planes) {
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const code = plane[row * map.width + col]
          const sheet = code ? sheets[codeTileset(code)] : null
          if (!sheet) continue
          const tileset = map.tilesets[codeTileset(code)]
          const k = codeAnimation(code)
          let tx: number
          let ty: number
          if (codeIndex(code) === AUTO) {
            // A Lines autotile: the piece of the neighbours it joins. A Dual grid one is drawn above.
            if (world.tilesetFormat(tileset) !== 'lines' || world.tileLayer(tileset, 0, 0) !== layer) continue
            const p = this.linesPieceAt(map, tileset, map.x + col, map.y + row, preview)
            tx = p.column
            ty = p.row
          } else if (k >= 0) {
            // An animation plays, on its first frame's layer.
            const a = world.animationOf(tileset, map.animations?.[k] ?? '')
            const shown = a && this.animationTile(tileset, a.name)
            if (!a || !shown) continue
            if (world.tileLayer(tileset, a.frames[0].column, a.frames[0].row) !== layer) continue
            tx = shown.column
            ty = shown.row
          } else {
            const i = codeIndex(code)
            tx = i % TILE_STRIDE
            ty = Math.floor(i / TILE_STRIDE)
            if (world.tileLayer(tileset, tx, ty) !== layer) continue
          }
          if (layer === 0) ctx.fillRect(x + col * tz, y + row * tz, tz, tz)
          drawTurned(ctx, sheet, tx * t, ty * t, t, t, x + col * tz, y + row * tz, tz, tz, codeTurn(code))
        }
      }
    }
    // The Lines autotile the pencil would put down, joined to its neighbours.
    if (previewHere && world.tilesetFormat(previewHere.tileset) === 'lines' && world.tileLayer(previewHere.tileset, 0, 0) === layer) {
      const sheet = this.sheet(previewHere.tileset)
      const p = this.linesPieceAt(map, previewHere.tileset, previewHere.x, previewHere.y, preview)
      if (sheet) drawTurned(ctx, sheet, p.column * t, p.row * t, t, t, x + (previewHere.x - map.x) * tz, y + (previewHere.y - map.y) * tz, tz, tz, 0)
    }
  }

  /** The Lines piece of an autotile at a world cell, joined to its neighbours (see runtime/autotiles.ts). */
  private linesPieceAt(map: GameMap, tileset: string, cx: number, cy: number, preview: World['autoPreview']) {
    return linesPiece(linesMask((x, y) => this.world.holdsAuto(map, tileset, x, y, preview), cx, cy))
  }

  /**
   * Draws a Dual grid autotile on a map's cells (c0, r0) to (c1, r1), its top left at (x, y)
   * on the canvas, as the game does: a piece at each corner where four cells meet, half a tile
   * off them, cut at the map's edges.
   */
  private drawDual(map: GameMap, tileset: string, x: number, y: number, c0: number, r0: number, c1: number, r1: number) {
    const { ctx, world } = this
    const sheet = this.sheet(tileset)
    if (!sheet) return
    const t = world.tileSize
    const z = this.zoom
    const preview = world.autoPreview
    const holds = (cx: number, cy: number) => world.holdsAuto(map, tileset, cx, cy, preview)
    // The parts come in world pixels: from the map's top left, then on the canvas.
    eachDualPart(map, map.x + c0, map.y + r0, map.x + c1, map.y + r1, t, holds, (sx, sy, w, h, px, py) =>
      ctx.drawImage(sheet, sx, sy, w, h, x + (px - map.x * t) * z, y + (py - map.y * t) * z, w * z, h * z),
    )
  }

  /** The tile an animation of a tileset shows now (playing on the page's clock), or null when it has no frame. */
  animationTile(tileset: string, name: string): { column: number; row: number } | null {
    const a = this.world.animationOf(tileset, name)
    if (!a?.frames.length) return null
    if (a.frames.length > 1) this.animated = true
    return a.frames[Math.floor((performance.now() * a.fps) / 1000) % a.frames.length]
  }

  /**
   * What the placed actors' `gizmos()` draw, over everything on the maps; a red frame around one
   * whose gizmos() fails (its card says why). Every actor is asked: gizmos may reach the screen
   * from one far out of it.
   */
  private drawGizmos() {
    const { canvas, world } = this
    const z = this.zoom
    for (const p of world.actorsInDepthOrder()) {
      const g = this.gizmos(p.placement)
      if (!g) continue
      if (g instanceof Error) {
        this.dashed(world.actorRect(p), DANGER)
        continue
      }
      const x = Math.round(this.ox + p.x * z)
      const y = Math.round(this.oy + p.y * z)
      const reach = g.reach * z
      if (x + reach < 0 || y + reach < 0 || x - reach > canvas.width || y - reach > canvas.height) continue
      paintCallsOn(g.calls, canvas, x, y, z)
    }
  }

  /**
   * Draws an actor with its feet at (x, y), in world pixels: its picture, or a dashed frame with
   * its name when it has none, a red one when its preview() fails or the game has no such actor.
   */
  private drawActor(actor: string, x: number, y: number, ink: typeof ON_DARK, placement?: Placement) {
    const { ctx, world, dpr } = this
    const z = this.zoom
    const p = this.picture(actor, placement)
    // A placed actor drawn with its own values has its own picture: drawn where it falls.
    const b = p && !(p instanceof Error) && placement && Object.keys(placement.values).length ? p : world.boundsOf(actor)
    if (p && !(p instanceof Error)) {
      ctx.drawImage(p.image, Math.round(this.ox + (x + b.x) * z), Math.round(this.oy + (y + b.y) * z), Math.round(b.w * z), Math.round(b.h * z))
      return
    }
    // A red frame: no such actor, or its preview() fails with these values (its card says why).
    const color = p === undefined || p instanceof Error ? DANGER : ink.active
    this.dashed({ x: x + b.x, y: y + b.y, w: b.w, h: b.h }, color)
    // Its name inside, cut to fit, once a tile is as large as a few letters.
    if (world.tileSize * z < NAME_FROM * dpr) return
    ctx.fillStyle = color
    ctx.font = `${Math.round(10 * dpr)}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const room = b.w * z - 6 * dpr
    let name = actor
    for (let n = actor.length - 1; n > 0 && ctx.measureText(name).width > room; n--) name = `${actor.slice(0, n)}…`
    ctx.fillText(name, Math.round(this.ox + (x + b.x + b.w / 2) * z), Math.round(this.oy + (y + b.y + b.h / 2) * z))
  }

  /** A dashed frame just inside a rectangle of the world. */
  private dashed(r: { x: number; y: number; w: number; h: number }, color: string) {
    const { ctx } = this
    const z = this.zoom
    const lw = Math.max(1, Math.round(this.dpr))
    ctx.strokeStyle = color
    ctx.lineWidth = lw
    ctx.setLineDash([3 * lw, 3 * lw])
    ctx.strokeRect(Math.round(this.ox + r.x * z) + lw / 2, Math.round(this.oy + r.y * z) + lw / 2, Math.round(r.w * z) - lw, Math.round(r.h * z) - lw)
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
      // centered on the turned frame (as the game draws it, see `expandPlaced` in runtime/paint.ts).
      const w = Math.round(r.w * z)
      const h = Math.round(r.h * z)
      const iw = image.width * z
      const ih = image.height * z
      drawTurned(ctx, image, 0, 0, image.width, image.height, left + (w - iw) / 2, top + (h - ih) / 2, iw, ih, p.placement.turn ?? 0)
      return
    }
    this.dashed(r, DANGER)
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
