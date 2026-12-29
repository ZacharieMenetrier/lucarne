# Tiles

- **One world.** Every map has its place in one world and is loaded when the game starts:
  no current map, nothing to switch. A door is an actor with a place.
- **No animated tiles** (2026-12-29, replacing the animations of a tileset, 2026-12-07): a tile
  is still. Water and lava are autotiles with frames; a torch or a flag is an animated sprite
  placed on the map, on the same clock. **Why:** no map of the games made so far had one, and
  they cost a second way to make animations, unlike a sprite's, with its own tool, marks, names
  and cells in the files. A map with one is refused, naming it, rather than read as empty and
  saved without it; the `animations` of an older tileset's file are left out.
  **Rejected:** every way tried to make both the same: a tileset's animated tiles in rows of
  their own (cut from where they are drawn), named animations in its card, one kind of sheet
  for sprites and tilesets. Come back to it when a map needs more moving tiles than placed
  sprites handle.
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

- **Maps added at run time** (2026-12-11, `addMap` since 2026-12-13): `addMap(name)` puts a
  map of the files in the world again, with its tiles, sprites and actors. The engine puts it
  on a row right of every map, one cell apart, at the first free place; the game never chooses
  where. It is named `<map>#<n>` and its actors' ids take the same `#<n>`, so
  `this.map === camera.map` and saves keep working. Maps added live only in the running game,
  never in the files.
  **Rejected:** a position given by the game (maps joined into a generated level; may come
  back with a reason); a map added keeping its map's name (two of them would be one room).
- **Changing tiles at run time** (2026-12-11): `setTile(x, y, tile)`, `clearTile(x, y, layer)`,
  `tileAt(x, y, layer)`, by the cell under a world point. A tile is `{ tileset, col, row, turn }`,
  or `{ tileset }` (its autotile), as the files name it; the game's
  tilesets are a type in its lucarne.d.ts. `setTile` paints as the pencil does (the tile's own
  layer); only `clearTile` names one, as only the eraser does. Changes live only in the running
  game; a game keeping them saves what it changed itself.
  **Rejected:** named tiles (a Name per tile in the tileset's card, typed): readable, but editor
  work for every tile the code touches; column and row are stable already.
- **A map added is the map as drawn** (2026-12-13, replacing "a copy is the map as it is"
  and `copyMap`): its file's tiles, sprites and actors, whatever the game changed in the maps
  of that file, even removed. A map is not copied from the world: half of it, its actors, can
  never be (a running script cannot be copied, nor an actor's state), so a copy of the tiles
  alone pretended. Maps are designs in the files; the world holds them, once from the start,
  and again for each `addMap`.
  **Rejected:** copying a map as it is now (tiles changed, actors anew: two rules for one map);
  a "template" kind of map, or maps kept out of the world: everything stays a map in the world.
- **Frozen maps** (2026-12-13): `map.frozen` freezes the actors a map placed, wherever they
  walk, and nobody else: the hero walks into a frozen room and plays. The map's Frozen switch
  in the editor (its ⋮ on the World page, `"frozen": true` in its file) sets what it starts
  with; a map added starts with its actors running. An actor runs when neither its own
  `frozen`, its map's nor `game.frozen` is set. Its `create()` runs as any frozen actor's.
  So a map that is only a pattern for `addMap` is a map like the others, frozen, that the
  player could still walk into.
  **Rejected:** freezing whoever stands in the map (the hero would freeze on entering);
  deferring a frozen actor's `create()` (frozen means still in time, not absent).
- **Any map can be removed** (2026-12-11): `map(name).remove()`, a map added or a map of the
  files, with the actors standing in it. A map of the files comes back with a restart, or
  added again with `addMap`. `map()`, `mapAt()` and `addMap()` all give a `MapRect`.

- **A rectangle tool for tiles** (2026-12-19): the World page's R paints what the pencil
  holds over the cells dragged across, filled, inside the map pressed, its block repeating
  from the cell pressed as a stroke and Fill lay it. Its own tool, beside Fill, as on the
  board.
  **Rejected:** a modifier on the pencil (hidden); an outline-only rectangle (a map's walls are
  drawn with a stroke).

- **Tileset width is chosen, 4 to 32 tiles** (2026-12-27): a tileset is as wide as its picture,
  set when it is made (New tileset's Columns, beside Rows) and changed from its bottom right
  corner, as its rows are. A tile's code is `row * 32 + column` whatever the width, so a
  resize never changes a code and never needs a remap: maps store the column and row already.
  Growing keeps every tile; shrinking cuts the tiles past the new width or height, as rows
  always did. Only the bottom right corner resizes a tileset: a column or row added on the left
  or on top would move the tiles under the maps.
  **Rejected:** remapping every map's codes on resize (the codes already need no change);
  one width for the whole game (a setting, when each tileset has its own art); a width fixed at
  8 (the picker had to show every tile at once, too small to read at 32).

**Open:** a picture-in-picture of a map on the board, redrawn as a tileset is drawn; a
tile's column and row shown on the board, for the code.
