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

**Open:** a picture-in-picture of a map on the board, redrawn as a tileset is drawn; a
rectangle tool for tiles; the game's code reading and changing tiles (hoed soil, an opened
door).
