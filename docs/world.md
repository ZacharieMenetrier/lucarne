# The World page

## The world page

The world page shows the whole world, every map at its place, with the tools over the maps,
and on the right the palette, then the maps listed under it.

- **The maps**, at the bottom right, as the other pages list theirs, at a fixed height
  that scrolls: one row each, with how many actors and sprites it holds; ▸ lists them
  under it, an actor that draws nothing (a spawner) included. A click on a map's row
  selects that map (the Map tool takes over), a click on an actor's or a sprite's row that
  one (Select takes over; Shift adds it). What is selected on the maps is lit in the list
  too: its map opens and the list scrolls to it. A map's ⋮ renames, freezes, duplicates or
  deletes it: **Freeze its actors** makes the actors it places start frozen in the game, and
  its row says **frozen** (see [Maps added](maps.md#maps-added)); an actor's or a sprite's ⋮ duplicates or deletes it. **+** makes a map one screen
  big, in free space.
- **The tools** float over the maps, top left, always the same seven: Select (V), the
  pencil (B), the eraser (E), Fill (G), the rectangle (R), the eyedropper (I) and the Map
  tool (M).
- **The palette**, on the right, has two tabs (or 1, 2): **Tiles** and **Objects** (the
  actors, then the sprites placed by themselves). Its tab is what the pencil puts down and
  what the eraser takes away; Select and the eyedropper work on everything. The page
  remembers the tab.
- **Tiles** is painting: only the tiles react, and the actors and sprites fade, out of the
  way; painting under a villager never grabs it. The tab shows one tileset at a time, at
  the panel's width (the list in its head switches to another). The maps are drawn layer by
  layer, as in the game; a tile on a layer of its own is marked in the tileset with its
  layer's place from the bottom. The pencil stamps the tiles picked (drag over several to
  pick a block), each on its layer; a bar over the maps shows them as they will be stamped,
  and flips or turns them (⇧H, ⇧V, ⇧T, as a selection on the board): a block turns whole.
  Picking tiles in a tileset starts them upright. Under the tiles, the tileset's animations
  play, each taken with a click; an autotile tileset shows its autotile, taken whole (a Lines
  one its pieces too, under it, to place by hand; a Dual grid one only the autotile). With an
  autotile, the maps show what a click would do as the pointer moves: the cell, and its
  neighbours joining it. **Fill** puts what the pencil holds over every cell joined to the
  one clicked (in its map) that holds the same on the pencil's layer, nothing included: the
  other layers stay, grass filled under flowers keeps them. **The rectangle** puts it over
  every cell of the rectangle dragged across, from the cell pressed to the one let go (inside
  that map). Each tile goes on its layer.
  A block of tiles repeats from the cell pressed, as a stroke stamps it.
- **The eraser** takes away the tiles of the layer chosen in its bar over the maps, or of
  **All layers**, which empties the cells ([ and ] go down and up the bar). Nothing else ever
  chooses a layer. With a layer chosen, the other layers fade: what it would take away is
  what shows. Painting, the eyedropper picks the top tile under it (an animation, an
  autotile, or a tile as it is turned); taken again on the same cell, the one under it.
- Out of the Tiles tab, the eyedropper picks what is in front: an actor, a sprite (as it is
  turned), else the tile. The palette shows it, and the pencil takes it.
- **The actors and sprites selected** show in a card over the maps, bottom right, only while
  some are, as the image's card on the Pixels page: their name, the code button (<>)
  before it (a click opens the actors' file on the Code page), then the sprites' turns and the actors' values.
  A click on its name folds it to that line, another unfolds it. ⌘D duplicates them, Delete
  deletes them and Esc selects nothing.
- **The Map tool** moves maps: a press on a map selects it and a drag moves it, whatever
  is on it; the corners of the map selected resize it. With the other tools a map never
  moves, so it is never dragged by accident. A map selected has no card: it has nothing to
  set. Delete deletes it (asked first). Duplicate (⌘D) copies it with its tiles, actors and
  sprites, one tile away from it on its right: touching, the game would walk from one into
  the other. Places leading into the map itself lead into the copy. Maps snap to whole
  tiles, stop against each other, and never get smaller than one screen.

## Placing actors on maps

`actors/villager.ts` says what a villager is; the map says where each one starts, and what
this one does differently. Every actor can be placed on the maps, from the **Objects** tab
of the world page.

- The Objects tab lists the actors first, each drawn by its own `draw()`: the editor runs the
  game's code, builds one of each outside the world with its declared defaults (its header,
  then its fields: no `create()`), and draws it. Each placed actor that sets values of its
  own is drawn with them, so a sprite declared per actor shows. In these pictures links read
  null, time is 0, and `use()` gives services built without `create()`. What it shows is the
  game's first frame. It runs the code again when what it runs with changed (the code, a
  sprite, a tileset, a font, a sound, the settings), here or in another app: on the page, or
  once it opens. An actor that draws nothing (a spawner) shows as a dashed frame; one with no
  `actors/<name>.ts`, or whose `draw()` throws with its values, as a red one (its card says
  why, with a link to the line on the Mac): what `draw()` needs must be declared, or set
  where its field is declared.
- The tab has one row per actor, with a search field to filter them (and the sprites under
  them) by name. The number
  at the right of a row says how many are placed; a click on it selects them all.
- The card of what is selected, small, at the bottom right of the maps, shows what the header
  of the actors selected declares, one line each (lines of text, places and links under
  their name), to set for them alone (several of the same kind at once; a value they do not
  share shows as `—`): a field, a switch, a dropdown for a `oneOf`, a picker of the game's
  sprites for a sprite. ↺ clears a value: the actor takes its header's default again. On the
  Mac, **Code** opens their file.
- Picking a row gives it to the pencil: a press puts one down, the pointer holding it by
  the middle of its sprite, and dragging before letting go puts it where it goes. It is
  then selected, its values in the card. A press on an actor or a sprite already placed
  drags it instead. One thing is picked at a time: an actor or a sprite.
- Actors snap to half tiles by their **sprite's frame**: the frame's top left goes on a
  half tile, and the feet follow wherever they are in it. Draw a character in a 16 × 16
  sprite where it should stand in its cell, and it fills a cell exactly (or stands between
  two), whatever its origin or its box. An actor drawn with several sprites snaps by its
  largest one, its body. One that draws no sprite has its feet on half tiles. The magnet
  at the bottom left of the maps (out of the Tiles tab) turns snapping off: actors and
  sprites then go anywhere, by the pixel. This browser remembers it.
- Select (V) takes actors and placed sprites alike: a click selects one, Shift adds or
  removes one, and dragging on the ground draws a box that selects what it touches (⌘A:
  everything). Dragging the selection moves it, into another map too, the one held
  snapping and the others following; the arrows nudge it by half a tile (a pixel with
  snapping off; Shift: a whole tile). ⌘C, ⌘X and ⌘V copy, cut and paste (at the pointer,
  or beside the copied ones), ⌘D duplicates, Delete removes. Undo covers it all.
- The eraser (E), on the Objects tab: a click removes the actor or the sprite under the
  pointer, and a stroke every one it crosses, leaving the tiles; one undo brings the whole
  stroke back.
- **Ids.** Every placed actor has a permanent id, 8 characters of lowercase base 36, unique in
  the whole game, written by the editor into its map file: links and saves rely on it. One
  placed, pasted as a copy or duplicated gets a new id; one dragged, nudged, cut and pasted,
  moved into another map, or on a map moved, renamed or resized keeps its own. A map read
  without ids (written by hand, or by another app) gets them, and is saved. At run time, a
  placed actor without an id, or two with the same, stops the game.
- When the game starts, the engine builds every placed actor, map by map (by name), in each
  map's order, after the services' `create()`; then each one's `create()` runs, in the same
  order. From then on it is an actor like any other: its scripts move it, from map to map if
  it walks there. The map only holds where it starts.
- A map that places an actor the game does not have stops the game with an error naming
  the map and the actor.

In the map file, an actor is its name, its id, its feet, in game pixels from the map's top
left corner (actors move with their map, and the ones left outside when a map shrinks go),
then the values set for this one alone, by name:

```json
  "actors": [
    { "actor": "villager", "id": "k3f9a2x1", "x": 40, "y": 96 },
    { "actor": "villager", "id": "p0q7m2c9", "x": 72, "y": 96, "lines": ["Nice weather."] }
  ]
```

## Placing sprites on maps

A table, a tree, a bookshelf: what only stands there is its sprite, placed on the map. It
needs no code: everything it is belongs to its art, as a tile's does.

- It is drawn among the actors, from the top of the world down by `y`, like them: the hero
  walks behind the bookshelf and in front of it. At the same `y`, the actor is in front. An
  animated sprite plays.
- Its **boxes**, drawn on the sprite's first frame (its card's **Boxes**), are walls, like a
  tile's: the actors whose tag collides with theirs stop against them (a pond's `water` box
  stops walkers, not flyers; see [Boxes and tags](boxes.md#boxes-and-tags)). A sprite without one (a rug) is walked
  over.
- Like a tile, it can be **turned**: mirrored, and by quarter turns, around its origin pixel.
  Its boxes turn with it: one chair drawn once faces both ways.
- It is not an actor: it has no code and no values, and `find`, `actorsIn` and
  `lucarne.actors()` never see it. Something the game reads or changes (a chest that opens,
  a sign to read) is an actor, with its code: write `actors/chest.ts`, and place it as an
  actor instead.
- A sprite is placed by itself once its card on the Pixels board says **Place on maps**
  (`"place": true` in its JSON): only those are listed, under the actors, in the
  **Objects** tab of the world page, so an actor's frames (the hero walking) never are. The
  game does not read it: it places whatever a map names. The pencil (B) places the sprite picked, held by the middle of its frame
  and snapped like an actor (the magnet turns snapping off), and selected; a press on a
  sprite already placed drags it, into another map too, and dragging just after placing
  puts the new one where it goes. The bar over the maps shows the sprite as it will land.
  The sprites selected flip and turn from their card (or ⇧H, ⇧V, ⇧T, as tiles), in their
  place, and the next ones are placed that way. Picking a sprite in the list starts it
  upright. The eraser (E) takes them away with the actors, leaving the tiles. Select takes
  them with the actors (see [Placing actors on maps](#placing-actors-on-maps)). Undo covers it all.
- A sprite belongs to the map that holds its origin pixel, and moves with it.
- Renaming a sprite renames it in every map; a sprite placed on a map cannot be deleted
  until it is erased from it. A map that places a sprite the game does not have stops the
  game with an error naming the map and the sprite.

In the map file, after the actors, a placed sprite is its name and where its origin is, in
game pixels from the map's top left corner, then its turn when it has one (the same numbers
as a tile's 4th, see [Maps](maps.md#maps): `5` is mirrored, then a quarter turn):

```json
  "sprites": [
    { "sprite": "bookshelf", "x": 72, "y": 48 },
    { "sprite": "chair", "x": 96, "y": 48, "turn": 4 }
  ]
```
