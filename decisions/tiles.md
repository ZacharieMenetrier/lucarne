# Tiles

- **One world.** Every map has its place in one world and is loaded when the game starts:
  no current map, nothing to switch. A door is an actor with a place.
- **Animated tiles are objects of a tileset** (2026-12-07): named, any of its tiles in any
  order, each at its own speed. Its tiles stay ordinary tiles. Its walls and layer are its first
  frame's (walls never move).
  **Rejected:** frames for the whole tileset (animated tiles rarely share a tempo); runs of
  neighbouring tiles. Never propose one clock per plain tileset.
- **Autotiles are formats chosen when a tileset is made**: Tiles, Dual grid, Lines (4
  neighbours), only. They use the common templates (dual grid: jess::codes', as TileMapDual);
  Lines uses index = mask (up 1, right 2, down 4, left 8), as no single standard exists. An
  autotile is fixed at its template's size and animates with whole-image frames, so its pieces
  stay in step. Never call them "ground": they are tiles, so one painted on a layer replaces
  what that layer had there.
  **Rejected:** the 47-tile blob, RPG Maker layouts.
- **Layers are the game's** (2026-12-07): each tile has a layer, set on its tileset and the same
  everywhere; painting a tile puts it on its layer, so the World page never chooses one.
  Actors and placed sprites have a layer too. A game without any has `main`. Layers are only
  drawing: walls stay tags. They replaced "above the actors" tiles. Since 2026-12-10 they are
  made on the Settings page.
- **Only the eraser chooses a layer**, in its bar over the maps, with All layers first.
  **Rejected:** every rule that guesses what to erase (the pencil's layer, the stroke's first
  cell): surprising and automatic.

- **Copies of maps at run time** (2026-12-11): `copyMap(name)` copies a map of the world with
  its tiles, sprites and actors. The engine puts it on a row right of every map, one cell apart,
  at the first free place; the game never chooses where. It is named `<map>#<n>` and its actors'
  ids take the same `#<n>`, so `this.map === camera.map` and saves keep working. Copies live
  only in the running game, never in the files.
  **Rejected:** a position given by the game (copies joined into a generated level; may come
  back with a reason); a copy keeping its map's name (two copies would be one room).
- **Changing tiles at run time** (2026-12-11): `setTile(x, y, tile)`, `clearTile(x, y, layer)`,
  `tileAt(x, y, layer)`, by the cell under a world point. A tile is `{ tileset, col, row, turn }`,
  `{ tileset, animation }` or `{ tileset }` (its autotile), as the files name it; the game's
  tilesets are a type in its lucarne.d.ts. `setTile` paints as the pencil does (the tile's own
  layer); only `clearTile` names one, as only the eraser does. Changes live only in the running
  game; a game keeping them saves what it changed itself.
  **Rejected:** named tiles (a Name per tile in the tileset's card, typed): readable, but editor
  work for every tile the code touches; column and row are stable already.
- **A copy is the map as it is** (2026-12-11): its changed tiles too, then each changes on its
  own (planes copied on the first change). A copy may be copied. Its actors start anew, as
  the map places them: a running script cannot be copied. Names stay flat: a copy is numbered
  among every copy made from its file (`dungeon#1` copied is `dungeon#3` when third), and its
  actors' ids are their file's with that number.
  **Rejected:** copies only from the files (a surprise once a map has changed); nested names
  (`dungeon#1#1`).
- **Any map can be removed** (2026-12-11): `map(name).remove()`, a copy or a map of the files,
  with the actors standing in it. A map of the files comes back only with a restart. `map()`,
  `mapAt()` and `copyMap()` all give a `MapRect` that can be removed; there is no `MapCopy`.

**Open:** a picture-in-picture of a map on the board, redrawn as a tileset is drawn; a
rectangle tool for tiles; a tile's column and row shown on the board, for the code.
