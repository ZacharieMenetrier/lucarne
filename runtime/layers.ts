// Layers: how deep everything is drawn. The game makes its own (named on the Pixels page, in a
// tileset's card), and game.json lists them from the bottom up:
//
//   game.json   { …, "layers": ["water", "main", "roofs"], "defaultLayer": "main" }
//
// Everything has a layer, and nothing paints on one by choice: a tile is on the layer its
// tileset gives it (tiles/<name>.json, set with the Layer tool), the same in every map, so
// painting a tile puts it on its layer and leaves the others alone. A sprite placed on a map
// is on its art's (sprites/<name>.json), an actor on its header's (`Actor.with({ layer: 'sky' })`),
// which its scripts may change (`this.layer = 'sky'`: a bird taking off). What has no layer of
// its own is on the default one: a game that never made a layer has one, "main", and
// everything is on it, drawn as before layers existed.
//
// Each layer is drawn in turn, from the bottom: first its tiles, then its actors and placed
// sprites from the top of the world down (by their feet). A roof is a layer above the actors'.
// Layers are only drawing: what stops an actor is its tags (see tags.ts), on whatever layer the
// wall is. A shadow falls on the tiles of its own layer and the layers under it, never on an
// actor (see screen.ts).
//
// Code names layers by their names; `lucarne dev` writes the game's into its lucarne.d.ts, so
// a misspelled one is a type error, and the engine checks them again as the game runs.

/**
 * A layer's name, as the tileset's card names it. In a game folder, lucarne.d.ts lists the
 * game's own (see server/gametypes.mjs): `'water' | 'main' | 'roofs'`.
 */
export type Layer = string

/** The one layer of a game that made none. */
export const DEFAULT_LAYER = 'main'

/** The most layers a game has: a few are plenty, and each is a pass over the screen. */
export const MAX_LAYERS = 16

/** Layers as game.json holds them: their names from the bottom up, and the default one. */
export interface LayerSettings {
  layers: string[]
  defaultLayer: string
}

/** A layer's name: one word, as the code writes it (letters, digits, `-`, `_`). */
export function isLayerName(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)
}

/** The layers as game.json holds them, read tolerantly: a name that is no word, or twice, is left out. */
export function parseLayers(raw: Record<string, unknown>): LayerSettings {
  const layers: string[] = []
  for (const n of Array.isArray(raw.layers) ? raw.layers : []) {
    if (typeof n === 'string' && isLayerName(n) && !layers.includes(n) && layers.length < MAX_LAYERS) layers.push(n)
  }
  if (!layers.length) layers.push(DEFAULT_LAYER)
  const named = typeof raw.defaultLayer === 'string' ? raw.defaultLayer : ''
  return { layers, defaultLayer: layers.includes(named) ? named : layers[0] }
}

let names: string[] = [DEFAULT_LAYER]
let byName = new Map<string, number>([[DEFAULT_LAYER, 0]])
let fallback = 0

/** Called by `loadGame`, before the game's code runs: the game's layers. */
export function setLayers({ layers, defaultLayer }: LayerSettings) {
  names = layers.length ? [...layers] : [DEFAULT_LAYER]
  byName = new Map(names.map((n, i) => [n, i]))
  fallback = byName.get(defaultLayer) ?? 0
}

/** How many layers the game has. */
export function layerCount() {
  return names.length
}

/** The place of the default layer, from the bottom (0). */
export function defaultLayer() {
  return fallback
}

/** A layer's name by its place. */
export function layerName(i: number) {
  return names[i] ?? names[fallback]
}

/** The place of a layer named in code, from the bottom; throws, saying `where`, for a name the game has not. */
export function layerIndex(name: unknown, where: string): number {
  const i = typeof name === 'string' ? byName.get(name) : undefined
  if (i === undefined) {
    const known = names.map((n) => JSON.stringify(n)).join(', ')
    throw new Error(`${where}: there is no layer ${JSON.stringify(name)} (the layers: ${known}). Layers are named in a tileset's card, on the Pixels page.`)
  }
  return i
}

/** The place of a layer named in the art (a tileset, a sprite): the default one when the game has no such layer (renamed since). */
export function artLayer(name: string | undefined): number {
  return (name !== undefined ? byName.get(name) : undefined) ?? fallback
}
