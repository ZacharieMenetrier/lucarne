# Boxes, walls and hits

## Boxes and tags

A **box** is a rectangle drawn on the art, on the Pixels page: on a sprite's frame, or on a
tile. Every box has a **tag**, which says what it is (`solid`, `hurt`, `water`). The code
reads them from the art; nothing is declared for them.

- They are placed as points are, in the image's card: its **Boxes** list one per tag, in the
  tag's color. **+** names one by its tag: one of the game's (offered as it is typed), or a
  new word, as the code writes it (`blade`), which becomes a tag of the game. A row chooses
  its box to draw; the chosen one has its trash (every frame, or every tile) and a double
  click renames its tag, in the whole game. A game has 32 tag slots: the art keeps each box's
  slot and `game.json` the names, so a box keeps its tag when it is renamed (the code's old
  name is then a type error, until it is renamed there too). The first slot is the default
  tag, `solid` unless renamed, the tag of a box written in code without one.
- On a sprite, a box is drawn on the **frame shown**, one per tag at most: a drag draws it
  from corner to corner, again to draw it anew, and a click in it takes it off that frame; ⌘Z
  undoes. A new box is drawn on every frame at first, as a new point is placed. A frame may
  lack a tag another has: a frame of a hit without a `hurt` box. Boxes are saved in each frame
  of `sprites/<name>.json`, in the frame's pixels, and stay on the art when the origin moves:
  `{ "duration": 100, "boxes": [{ "tag": 0, "x": 3, "y": 12, "width": 10, "height": 4 }] }`.
- On a tileset, a box is drawn on a tile, one per tag at most: a click on a tile without one
  covers it, a drag draws part of it (its bottom half, a post in its middle), a click in it
  takes it off. Every map using that tile then has it.
- `s.box(tag)` is the box of that tag on the sprite's frame, placed and mirrored as the
  picture is, `{ x, y, width, height, tag }`; null when the frame has none. A tag the game
  has not throws: `lucarne dev` writes the game's tags into its `lucarne/lucarne.d.ts`, so a
  misspelled one is a type error first.
- `box.as(tag)` is the same rectangle with another tag.

**Physics.** An actor's **box** is its body: one, the same on every frame, never mirrored
(one that changed would push the actor into walls). Its tag says what it collides with.

- An actor has the box its header gives it, and none otherwise:
  `Actor.with({ box: sprite('hero').box('solid') })`, the box of the sprite's first frame,
  relative to its origin, which is where the actor stands (an actor draws its sprite at (0,
  0)). Its header can also write one, `box: { x: -5, y: -4, width: 10, height: 4 }`, of the
  first tag unless it names one (`tag: 'flying'`). A class that extends it inherits it, and
  may give its own. `x`, `y` and `box` are the engine's: a field named so is refused by
  TypeScript.
- `this.box` is each actor's own: the code may change it as the game runs (a hero crouching)
  by setting a new one, or set it to `null`. A hero that flies keeps its feet and changes
  its tag: `this.box = this.box!.as('flying')`. A box is frozen: changing one in place throws,
  since the engine would not know it moved.
- The **collision matrix**, on the Settings page, says which tags block each other: one
  check per pair, both ways (water blocks a walker exactly when a walker is blocked by
  water). By default only the first tag collides with itself. In `game.json`, `collide`
  lists the pairs of slots: `"collide": [[0, 0], [0, 1]]`. A tag that collides with nothing
  (a coin's) is walked through, and walks through everything.
- The walls are the boxes of the **tiles** and of the **sprites placed on the maps** (see
  [Placing sprites on maps](world.md#placing-sprites-on-maps)), and everything **outside the maps**, which stops every box:
  the camera never leaves the maps, so nothing that collides does either. Two maps that touch
  are open to each other. A game with no maps has no walls.
- `move(dx, dy)` goes along x, then along y, each stopping at the first wall or actor's box
  on its way whose tag collides with the mover's: an actor pushed into a wall diagonally
  slides along it. The way is swept, so no speed goes through a wall, however thin. It
  returns `true` when the actor went the whole way and `false` when something stopped it (an
  enemy turns around).
- An actor that runs into the corner of a wall by at most half its box's largest side is
  nudged around it, at its own speed, instead of stopping dead: walking into a corridor one
  tile wide, or a door, does not need lining up to the pixel, whichever way it goes in.
- `place(x, y)` ignores walls, and an actor placed inside one (or inside another actor) can
  always walk out of it.
- `this.canReach(x, y)` says whether the actor could go **straight** to (x, y) without a wall
  in the way, its box swept along the line (its feet when it has none, as the first tag): an
  enemy that can't stops instead of walking into the wall. It looks at the walls that never
  move (tiles, placed sprites, outside the maps) whose tags collide with its box's, not at
  actors: the one it goes to would always be in the way, and the others move. Running along
  a wall's edge is not entering it; a corner clipped is (no nudging), and a wall it is
  already in does not count.

  ```ts
  *chase(): Script {
    for (;;) {
      const hero = find(Hero)
      if (hero && this.canReach(hero.x, hero.y)) this.move(Math.sign(hero.x - this.x), Math.sign(hero.y - this.y))
      yield wait()
    }
  }
  ```
- The matrix is only for what blocks: `touching()` and `actorsIn()` find what they are asked
  for, whatever is checked.

```json
{
  "version": 1,
  "boxes": [
    { "column": 0, "row": 2, "tag": 0, "x": 0, "y": 0, "width": 16, "height": 16 },
    { "column": 3, "row": 2, "tag": 1, "x": 0, "y": 8, "width": 16, "height": 8 }
  ]
}
```

`tiles/<name>.json` lists the boxes of the tiles by column and row, like the cells of a map,
with their tag's slot and their rectangle in pixels inside the tile. It exists only when
some tile has one.

## Areas: hits and hurts

A blade that cuts, the spot where a slime can be hurt, a smell a guard notices: what an actor
**occupies** for queries, besides its body. Like drawing, it is immediate: an area lives the
update it is occupied in, so an actor occupies what it occupies every update, from a script,
and nothing is ever left behind.

```ts
export default class Slime extends Actor.with({ box: sprite('slime-idle').box('solid') }) {
  look = animation(sprite('slime-idle'))

  create() { this.start(this.live()) }

  *live(): Script {
    for (;;) {
      this.occupy('hurt', this.look.sprite.box('hurt'))     // null on frames without one: nothing
      for (const h of this.touching(Hero, 'hurt', 'hurt')) h.hurtBy(this)
      yield wait()
    }
  }

  draw() { screen.sprite(this.look.sprite) }
}

// in the hero's script that holds the sword
if (this.striking) this.occupy('blade', this.sword.sprite.box('blade'))
for (const s of this.touching(Slime, 'blade', 'hurt')) s.hurtBy(this)
```

- `this.occupy(tag, area)`: `area` is `{ x, y, width, height }` relative to the actor where it
  is now, as a box is; a sprite's box is one (`this.look.sprite.box('hurt')`), and any
  rectangle the code makes is too. `null` occupies nothing: the art's frames without that
  box give invincibility frames, with no code. An actor may occupy several areas, of several
  tags.
- **Queries read the update before.** When every script has run, the areas are frozen; the
  next update's queries see them all, whoever occupied first. An area occupied for a single
  update is seen by everyone, once. Areas occupied in `create()` are seen in the first update.
- `this.touching(Type, mine, theirs)` gives the actors of that class whose area tagged
  `theirs` overlaps one of this actor's tagged `mine`, in creation order, itself left out.
  `actorsIn(area, Type, tag)` gives the actors whose area tagged so overlaps a rectangle of
  the world (an explosion).
- Areas never block anything: physics is `box`'s.
- An area lives one update: a script that waits (`yield wait(60)`) occupies nothing
  meanwhile, so an actor keeps what it occupies in a loop of its own, next to what it does.
  A frozen actor occupies nothing. A blade held over five updates hits five times: what
  counts as a new hit (a list of who was hit, invincibility frames) is the game's.
- Drawing and occupying are separate calls: a ghost one player sees still hurts everyone,
  and a hero blinking after a hit is still there.
