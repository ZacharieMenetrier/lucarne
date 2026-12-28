# The World page

## The world page

The world page shows the whole world, every map at its place. At its left edge, three icons are
its three modes: **Maps**, **Tiles** and **Objects** (or 1, 2, 3). In each, only what it names
reacts on the maps, with the tools for it at their top left, and the panel beside the icons shows what to work with.
On the right is what is selected. The page remembers the mode, and each mode the tool it was left
with.

- **Maps** moves maps: a press on a map selects it and a drag moves it, whatever is on it; the
  corners of the map selected resize it. There is no tool to choose, and in the other modes a map
  never moves, so it is never dragged by accident. Delete deletes the map selected (asked first).
  Duplicate (⌘D) copies it with its tiles, actors and
  sprites, one tile away from it on its right: touching, the game would walk from one into
  the other. Places leading into the map itself lead into the copy. Maps snap to whole
  tiles, stop against each other, and never get smaller than one screen.
- Its panel lists the maps, in [groups](editor.md#maps-songs-and-sounds) or in none: one row each, whose arrow opens it on the actors and sprites it
  holds, an actor that draws nothing (a spawner) included. **New Map**, in the + over them, makes one one
  screen big, in free space, its name typed in the list. A click on a map's row
  selects that map and shows it whole, a click on an actor's or a
  sprite's row that one (⌘, Ctrl or ⇧ + click adds more), with one screen of
  the game around it: its values show on the right, and in the Objects mode it is still selected,
  to be moved. What is selected on the maps is lit in the list
  too: its map opens and the list scrolls to it. In a map's menu, **Freeze its actors** makes the
  actors it places start frozen in the game, and its row says **frozen** (see
  [Maps added](maps.md#maps-added)); an actor's or a sprite's duplicates or deletes it.
- **Tiles** is painting: only the tiles react, and the actors and sprites fade, out of the
  way; painting under a villager never grabs it. Its tools are the pencil (B), the eraser (E),
  Fill (G), the rectangle (R) and the eyedropper (I). The panel shows one tileset at a time, at
  its width (the list in its head switches to another). The maps are drawn layer by
  layer, as in the game; a tile on a layer of its own is marked in the tileset with its
  layer's place from the bottom. The pencil stamps the tiles picked (drag over several to
  pick a block), each on its layer; a bar beside the tools shows them as they will be stamped,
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
- **The eraser** takes away the tiles of the layer chosen in its bar beside the tools, or of
  **All layers**, which empties the cells ([ and ] go down and up the bar). Nothing else ever
  chooses a layer. With a layer chosen, the other layers fade: what it would take away is
  what shows. Painting, the eyedropper picks the top tile under it (an animation, an
  autotile, or a tile as it is turned); taken again on the same cell, the one under it.
- **Objects** is for the actors and the sprites placed by themselves. Its tools are Select (V),
  the pencil (B), the eraser (E) and the eyedropper (I), which picks the actor or the sprite in
  front (as it is turned): the panel shows it, and the pencil takes it. See
  [Placing actors on maps](#placing-actors-on-maps).
- **What is selected** shows on the right: on one line, the map and
  the actor or the sprite on it (`village / villager`), with a button that brings the view to it; then the sprites' turns, or the actors' **Script** (a click opens its file on the
  Code page) and their values; a map's name and its size. With nothing selected, it shows the map last worked on. ⌘D duplicates it, Delete
  deletes it and Esc selects nothing. Going to the Tiles mode selects nothing either.

## Placing actors on maps

`actors/villager.ts` says what a villager is; the map says where each one starts, and what
this one does differently. Every actor can be placed on the maps, in the **Objects** mode
of the world page.

- Its panel lists the actors first, each drawn by its own `preview()` (see
  [In the editor](actors.md#in-the-editor-preview-and-gizmos)): the editor runs the
  game's code, builds one of each outside the world with its declared defaults (its header,
  then its fields: no `create()`), and draws it. Each placed actor that sets values of its
  own is drawn with them, so a sprite declared per actor shows. In these pictures links read
  null, time is 0, and `use()` gives services built without `create()`. It runs the code again when what it runs with changed (the code, a
  sprite, a tileset, a font, a sound, the settings), here or in another app: on the page, or
  once it opens. An actor without a `preview()` shows as a dashed frame with its name; one with no
  `actors/<name>.ts`, or whose `preview()` throws with its values, as a red one (its card says
  why, with a link to the line on the Mac).
- **Gizmos**, at the bottom left, shows or hides what the placed actors' `gizmos()` draw over the
  maps, all at once: ranges, zones. They hide while tiles are painted. This browser remembers it.
- It shows each actor's picture, its name under it, then the sprites', all in one scroll,
  with a search field to filter them by name. What is in no folder comes first, then a title for
  each folder: those inside `actors/` for the actors (`Actors / enemies`), the
  [groups](editor.md#controls) of the Pixels page for the sprites (`Sprites / farm`). The line over the
  pictures says the folder they are of; a click on it lists the folders, to go to one. The
  eyedropper brings what it takes
  into view. The number
  in the corner of a picture says how many are placed; a click on it selects them all.
- What is selected, on the right, shows what the header
  of the actors selected declares, one line each (texts, places and links under
  their name), to set for them alone (several of the same kind at once; a value they do not
  share shows as `—`): a field, a switch, a dropdown for a `oneOf`, a picker of the game's
  sprites for a sprite. A text shows its words: a click on them opens it on the Texts page, where
  they are written, and its arrow lists the game's texts, to say another one or, by typing a name no
  text has, to start a new one ([Texts](texts.md)). ↺ clears a value: the actor takes its header's default again. On the
  Mac, **Code** opens their file.
- Picking one gives it to the pencil: a press puts one down, the pointer holding it by
  the middle of its sprite, and dragging before letting go puts it where it goes. It is
  then selected, its values in the card. A press on an actor or a sprite already placed
  drags it instead. One thing is picked at a time: an actor or a sprite.
- Actors snap to half tiles by their **sprite's frame**: the frame's top left goes on a
  half tile, and the feet follow wherever they are in it. Draw a character in a 16 × 16
  sprite where it should stand in its cell, and it fills a cell exactly (or stands between
  two), whatever its origin or its box. An actor drawn with several sprites snaps by its
  largest one, its body. One that draws no sprite has its feet on half tiles. The magnet
  at the bottom left of the maps (in the Objects mode) turns snapping off: actors and
  sprites then go anywhere, by the pixel. This browser remembers it.
- Select (V) takes actors and placed sprites alike: a click selects one, Shift adds or
  removes one, and dragging on the ground draws a box that selects what it touches (⌘A:
  everything). Dragging the selection moves it, into another map too, the one held
  snapping and the others following; the arrows nudge it by half a tile (a pixel with
  snapping off; Shift: a whole tile). ⌘C, ⌘X and ⌘V copy, cut and paste (at the pointer,
  or beside the copied ones), ⌘D duplicates, Delete removes. Undo covers it all.
- The eraser (E): a click removes the actor or the sprite under the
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
    { "actor": "villager", "id": "p0q7m2c9", "x": 72, "y": 96, "says": "nice-weather" }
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
  puts the new one where it goes. The bar beside the tools shows the sprite as it will land.
  The sprites selected flip and turn from their card (or ⇧H, ⇧V, ⇧T, as tiles), in their
  place, and the next ones are placed that way. Picking a sprite in the tab starts it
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
