# Maps and tiles

## Maps

The whole game sits in one world. Each map (`maps/<name>.json`) has its place in it, and the
engine draws every map itself, layer by layer (see [Layers](#layers)), from the tilesets in `tiles/`: there is
nothing to write in the code. A door to another map is an actor with a place, where it
leads (see [Places](actors.md#places-and-links)).

- `tileSize` (`game.json`, 16 unless set) is the size of a tile, for the whole game. It
  cannot change once a map or a tileset exists (64 at most).
- A tileset is made in one of three formats, chosen in **New tileset** and never changed
  (see [Autotiles](#autotiles)): **Tiles**, placed one by one, always 8 tiles wide and growing only in
  rows (a narrower one, made elsewhere, gets empty columns on its right when the editor opens
  it); or an autotile, **Dual grid** or **Lines**, 4 × 4 tiles, which the map lays out by itself.
- A map is never smaller than the screen (its `columns` × `rows`), and maps never overlap
  (they may touch).
- `map('town')` says where a map is, in game pixels: `{ name, x, y, width, height }`
  (to start the hero in it, or keep it inside). `mapAt(x, y)` gives the map under a point,
  or null between maps.
- The camera stays inside the map of the actor it follows, and stops at its edges. When
  that actor goes into another map, the camera snaps to it at once: the maps around the one
  shown never appear. Outside every map, the camera follows freely.
- A cell holds **one tile per layer** (see [Layers](#layers)): grass, a flower over it, a roof above
  the actors. Painting a tile replaces the one of its layer in that cell and leaves the others.
- A tileset may have **animations** (see [Animated tiles](#animated-tiles)), and an autotile tileset plays its
  frames.

```json
{
  "version": 1,
  "x": 0, "y": 0, "width": 24, "height": 14,
  "tilesets": ["house", "outdoor"],
  "cells": [
    [1, 3, 1], [1, 3, 1], null, …
  ]
}
```

Positions and sizes are in tiles. A tile is `[tileset, column, row]`, the tileset by its
place in `tilesets` and the tile by its column and row in that tileset, so a tileset can
grow downward without moving the tiles maps use. A turned tile has a 4th number, left out
when it is 0: its quarter turns clockwise (1 to 3), plus 4 when it is mirrored left to right
first (`[0, 3, 1, 5]`: mirrored, then a quarter turn). Its boxes turn with it. An animation
is `[tileset, "torch"]` (its turn after, when it has one), an autotile `[tileset]` alone. A
cell is its tile, a list of its tiles when it holds more than one (`[[0, 0, 0], [1, 2, 0]]`:
grass, a flower), or `null` when it is empty.

## Layers

Everything is drawn on a **layer**, and the game makes its own: water, ground, details,
roofs. Each layer is drawn in turn, from the bottom: first its tiles, then its actors and the
sprites placed on it, from the top of the world down (by their feet). A roof is a layer above
the actors'. A game that made none has one, `main`, and everything is on it.

- **Nothing paints on a layer by choice.** A tile is on the layer its tileset gives it, the
  same in every map, set with the **Layer tool** (U): choose a layer in the tileset's card,
  then click a tile, or drag over tiles. Painting a tile then puts it on its layer. An
  animation is on its first frame's. An autotile is on one, all of its tiles, picked in its
  card's **Layer**, as a sprite's.
- **One layer is the default** (marked with a figure in a tileset's card): what has no layer
  of its own is on it, the actors and most tiles.
- **The layers are made on the Settings page**, the one place for them, top first: add one
  (on top), rename one in its field (in the whole game), move it up or down, make it the
  default, or delete it (refused while a tile or a sprite is on it). A tileset's card lists
  them to put tiles on, and its arrow goes there. `game.json` keeps them from the bottom up:
  `"layers": ["water", "main", "roofs"], "defaultLayer": "main"`.
- **A sprite placed on maps** is on its art's layer, picked in its card's **Layer** (shown
  with Place on maps): a rug on the floor, under the actors.
- **An actor** is on its header's: `Actor.with({ layer: 'sky' })`, else the default. Its
  scripts may change it, `this.layer = 'sky'`: a bird taking off, a hero climbing onto a
  bridge. `lucarne dev` writes the game's layers into its `lucarne/lucarne.d.ts`, so a misspelled one
  is a type error; `lucarne.actors()` shows each actor's.
- **Layers are only drawing.** A wall on any layer stops what its tag collides with (see
  [Boxes and tags](boxes.md#boxes-and-tags)): a walker under a bridge passes its railings by their tag, not their layer.
- A **shadow** falls on the ground and on the tiles of its own layer and the layers under
  it, never on an actor (see [Shadows](drawing.md#shadows)): a roof above the hero covers the hero's shadow.
- `tiles/<name>.json` lists the tiles on a layer of their own (the others are on the default
  one): `"layers": [{ "column": 1, "row": 4, "layer": "roofs" }]`. An older tileset's tiles
  "above the actors" go on a layer `above`, which the editor adds to the game's, on top.

## Animated tiles

A tileset's **animation** is its own thing, named (`torch`, `water`), made of any of its
tiles in any order (one may come back, to show longer), played at its own speed. Its tiles
stay tiles: the World page places either.

- **Making one**: the tileset's card, **Animations**, + names it, and the Animation tool takes
  over: a click on a tile adds it as the next frame. The board marks each tile with its
  frames' numbers ("2·4": shown second and fourth). The frames panel (A) shows the frames in
  turn: drag to reorder, duplicate to show one again right after, delete, and the speed (frames
  per second). The chosen row's trash deletes it (refused while a map holds it); a double click
  renames it, on every map.
- **On a map**, every cell of it plays in step, on the game's clock (`time.ms`, as the sprites
  placed on the maps). It is its first frame in everything but looks: its layer, its walls
  (walls never move; something whose wall changes, a spike trap, is an actor).
- `tiles/<name>.json`: `"animations": [{ "name": "torch", "fps": 8, "frames": [[0, 3], [1, 3]] }]`,
  each frame a tile's column and row.

## Autotiles

An autotile tileset's tiles are laid out by the map: a cell holds the autotile itself
(`[tileset]` in the file), and its piece is worked out as it is drawn, from the cells
around. Its format is chosen in **New tileset** and never changes: it is made at the exact
size of its template, 4 × 4 tiles (never resized), and the board shows the template faintly
over it, to draw on. It may have **frames**, side by side like a sprite's (A): every piece
plays them in step, so its edges never tear.

- **Dual grid** (grass, water, sand, floors): a painted cell is "this is grass". Its pieces
  are drawn half a tile off the cells, one at each corner where four cells meet, from which
  of those four hold it: the edges of what is painted fall on the cells' edges. The template
  is jess::codes' (the one TileMapDual and most dual-grid art use), the empty piece at the
  bottom left, the full one at column 2, row 1. Its walls are the boxes drawn on the full
  piece, on every cell painted: the whole cell for water. It needs an even tile size.
- **Lines** (fences, pipes, rails, paths a tile wide): a painted cell joins the cells above,
  right, below and left of it that hold it. Its 16 pieces are whole tiles, each at the place
  of its mask, four to a row: up 1, right 2, down 4, left 8 (the piece joining all four is
  at column 3, row 3). Each piece has its own boxes. A piece may also be placed by hand from
  the tileset: it then never changes.
- An autotile joins only itself (its tileset, on its layer), and a cell holds one thing per
  layer: an autotile painted on a layer replaces what was on that layer there. Maps that
  touch continue each other's; a cell outside every map counts as the cell next to it, so no
  edge shows along a map's border.
- `tiles/<name>.json`: `"format": "dual"` (or `"lines"`), and its frames' durations when it
  has more than one: `"frames": [{ "duration": 200 }, { "duration": 200 }]`.
