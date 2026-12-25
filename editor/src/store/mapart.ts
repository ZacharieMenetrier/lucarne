// A map drawn small, for its card in the store and its row in the search (⌘P): its tiles as the
// game lays them, its sprites over them. Its actors are code, which has not run: they do not show.

import { h } from '../dialog'
import { codesAt, type GameMap } from '../map'
import { toImageData } from '../png'
import { originOf, tileLayerName, type Sprite } from '../sprite'
import { eachDualPart, linesMask, linesPiece } from '../../../runtime/autotiles'
import { drawTurned } from '../../../runtime/canvas'
import type { LayerSettings } from '../../../runtime/layers'
import { holdsAutoIn } from '../../../runtime/maps'
import { AUTO, TILESET_COLUMNS, codeAnimation, codeIndex, codeTileset, codeTurn, turnedAround } from '../../../runtime/tilecodes'

/** The map's picture, at most `size` pixels wide on screen. `art`: its tilesets and sprites, by board name. */
export function mapPicture(map: GameMap, art: ReadonlyMap<string, Sprite>, tileSize: number, layers: LayerSettings, size: number): HTMLCanvasElement {
  const canvas = h('canvas', { className: 'thumb', width: map.width * tileSize, height: map.height * tileSize, title: map.name })
  canvas.style.width = `${Math.min(size, canvas.width)}px`
  drawMap(canvas.getContext('2d')!, map, art, tileSize, layers)
  return canvas
}

/** Draws a map from its top left at the context's origin, a game pixel being its unit. */
export function drawMap(ctx: CanvasRenderingContext2D, map: GameMap, art: ReadonlyMap<string, Sprite>, tileSize: number, { layers, defaultLayer }: LayerSettings) {
  const t = tileSize
  const sheets = new Map([...art].map(([name, s]) => {
    const c = h('canvas', { width: s.frames[0].width, height: s.frames[0].height })
    c.getContext('2d')!.putImageData(toImageData(s.frames[0]), 0, 0)
    return [name, c]
  }))
  for (const layer of layers) {
    const on = (tileset: Sprite, column: number, row: number) => tileLayerName(tileset.meta, column, row, layers, defaultLayer) === layer
    for (const name of map.tilesets) {
      const tileset = art.get(`tiles/${name}`)
      if (tileset?.meta.format !== 'dual' || !on(tileset, 0, 0)) continue
      eachDualPart(map, map.x, map.y, map.x + map.width - 1, map.y + map.height - 1, t, (cx, cy) => holdsAutoIn(map, name, cx, cy),
        (sx, sy, w, hh, x, y) => ctx.drawImage(sheets.get(`tiles/${name}`)!, sx, sy, w, hh, x - map.x * t, y - map.y * t, w, hh))
    }
    for (let i = 0; i < map.width * map.height; i++) {
      const col = i % map.width
      const row = Math.floor(i / map.width)
      for (const code of codesAt(map, i)) {
        const name = map.tilesets[codeTileset(code)]
        const tileset = art.get(`tiles/${name}`)
        if (!tileset) continue
        const k = codeAnimation(code)
        let at = { column: codeIndex(code) % TILESET_COLUMNS, row: Math.floor(codeIndex(code) / TILESET_COLUMNS) }
        let from = at
        if (codeIndex(code) === AUTO) {
          if (tileset.meta.format !== 'lines') continue
          at = linesPiece(linesMask((cx, cy) => holdsAutoIn(map, name, cx, cy), map.x + col, map.y + row))
          from = { column: 0, row: 0 }
        } else if (k >= 0) {
          const first = tileset.meta.animations?.find((a) => a.name === map.animations?.[k])?.frames[0]
          if (!first) continue
          at = from = first
        }
        if (on(tileset, from.column, from.row)) drawTurned(ctx, sheets.get(`tiles/${name}`)!, at.column * t, at.row * t, t, t, col * t, row * t, t, t, codeTurn(code))
      }
    }
    for (const p of map.sprites) {
      const sprite = art.get(p.sprite)
      if (!sprite || (sprite.meta.layer && layers.includes(sprite.meta.layer) ? sprite.meta.layer : defaultLayer) !== layer) continue
      const { width, height } = sprite.frames[0]
      const o = originOf(sprite.meta)
      const r = turnedAround({ x: -o.x, y: -o.y, width, height }, p.turn ?? 0)
      drawTurned(ctx, sheets.get(p.sprite)!, 0, 0, width, height, p.x + r.x, p.y + r.y, r.width, r.height, p.turn ?? 0)
    }
  }
}
