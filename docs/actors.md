# Actors

## Actors

An actor is one file, `actors/<name>.ts`: a class that extends `Actor` as the default
export. The name is the file's (lowercase, `-` and `_`): maps place an actor by it. Folders in
`actors/` only sort (`actors/enemies/slime.ts` is still `slime`). A class
in `code/` that extends `Actor` is an actor that is never placed (it can be spawned).

- Its **header**, `Actor.with({ … })`, declares what the editor can set (see [Declarations](#declarations-the-code-declares-the-editor-sets)).
  Its plain fields are its own state: never shown, never set by maps or `spawn`.
- `create()` runs once, in the world, with its values set: what a constructor would do. Scripts
  start there. There is no `update()`: TypeScript refuses one, and so does the engine.
- `draw()` draws the actor **around itself**: (0, 0) is where it is, and a sprite drawn at
  (0, 0) puts its origin pixel there (set the origin between a character's feet). Actors
  are drawn from the top of the world down, by `y`: the lower one is in front. An actor
  without `draw()` draws nothing. `draw()` runs once after each update, for the actors near a
  player's camera: what it draws is recorded, and every displayed frame paints it between the
  last two updates (motion stays smooth at 120 Hz). Online, it runs on each player's own
  machine, on their copy of the actor: it draws from the actor's fields ([Online](players.md#online)).
- `spawn(Hero, { x, y, player })` makes it that player's, for good (`actor.player`): it reads
  their buttons in its scripts, and online it lives on their machine
  ([A player's own actors](players.md#a-players-own-actors)).
- `spawn(Hero, { x: 160, y: 90, speed: 2 })` creates one, with its position and declared
  values only; never `new`, which throws. `create()` has run when `spawn` returns, and the
  scripts it started have run to their first `yield`.
- `this.start(script)` starts a script owned by the actor (see [Scripts](scripts.md#scripts)).
- `this.move(dx, dy)` moves; `this.place(x, y)` jumps there with no in-between (a door, a
  teleport); `this.remove()` takes the actor out of the world **now**: it leaves every query,
  its scripts stop (their `finally` blocks run before `remove()` returns), and it is no longer
  drawn. Called by its own script, that script ends there too, as `return` would. After that,
  `move`, `place`, `start` and `touching` throw; its fields can still be read (`.removed` says).
- `this.touching(Coin)` gives the actors whose box overlaps this one's (its feet when it has
  none), in creation order, whatever their tags. **Whoever moves does the checking; passive
  things only have methods**: the hero checks `this.touching(Coin)` and calls
  `coin.collect()`, and coins, chests, signs and spikes cost nothing per update. With two
  tags, `this.touching(Slime, 'blade', 'hurt')` gives the slimes whose `hurt` area overlaps
  one of this actor's `blade` areas (see [Areas: hits and hurts](boxes.md#areas-hits-and-hurts)).
- `this.id` is a placed actor's permanent id (null for one spawned; `k3f9a2x1#2` in the
  second map added from its file, see [Maps added](maps.md#maps-added)), `this.map` the name
  of the map under its feet (null outside every map).
- An actor has a box when its header gives it one, usually a sprite's (see "Boxes and
  tags"). The walls and the other actors' boxes whose tags collide with its own stop it;
  without one, it goes through everything.
- Something that only stands there (a table, a tree) is no actor: a map places its sprite
  directly, with no code (see [Placing sprites on maps](world.md#placing-sprites-on-maps)).
- An actor draws only itself: the UI is the game service's `ui()` (see [Text and UI](services.md#text-and-ui)).
- `find(Hero)` gives the first actor of that class in the world (or of a class that extends
  it), or null. `byId(id)` gives the placed actor with that id, or null (`byId(id, Chest)` is a
  `Chest | null`, and throws when it is another class).
- `actorsIn({ x, y, width, height })` gives the actors in a part of the world, in creation
  order: the ones whose box overlaps it, and the ones without a box whose feet are in it
  (edges that only touch do not count). `actorsIn(area, Cat)` keeps only cats. It is what
  "who is in front of me", "what did the explosion reach" or "is the door's way clear" ask.
  `actorsIn(area, Slime, 'hurt')` asks the areas slimes occupied instead (see "Areas: hits
  and hurts").
- Every actor always runs: the engine never puts the far ones to sleep. An actor that should
  rest away from the player waits for the room: `yield until(() => this.map === camera.map)`
  (see [Camera](drawing.md#camera)).
- The engine keeps every actor on a grid of 32-pixel cells, and looks only near what it is
  asked about: walls and `actorsIn` cost the same however many actors are elsewhere. It
  sees every change of `x`, `y` or `box`, however it is made (`move`, `place`, or setting
  them). A position or a box that is no number (`NaN`, from a division by zero) stops the
  game with an error naming the actor, rather than taking it out of the walls unseen.

**Construction order.** `spawn`, and placing an actor on a map, build it in this order: the
`Actor` constructor sets its position, its box and every declared value; then its class's
fields run, and see them (`body = animation(this.face)` gets the face the map set); then it
joins the world; then `create()` runs. When the game starts, every placed actor is built and
in the world before any of them runs `create()`, so every link resolves in `create()`.

A frame draws the actors near the screen, however many the world holds: the engine learns
how far from its feet each actor draws, and draws the far ones only once in a while, in turn,
to see whether they reach the screen (a long beam from off screen still shows). `draw` only
draws, so how often it runs never changes the game.

Displays refresh at other rates (120 Hz, 144 Hz…), so on each displayed frame the engine
draws every actor between where it was before its last update and where it is now: motion
is smooth on any display, with no `dt` in the game's code. An actor just created or placed
is drawn where it is. On a 60 Hz display, each frame shows the last update as it is.
`draw` only draws: changing the game there throws (see [What may run where](scripts.md#what-may-run-where)).

## In the editor: preview and gizmos

`draw()` is the game's. What an actor shows in the editor, it says with two other methods, which
the game never calls:

```ts
export default class Guard extends Actor.with({ face: sprite('guard'), sight: number(48) }) {
  body = animation(this.face)

  draw() { screen.sprite(this.body.sprite) }

  preview() { this.draw() }                                       // it looks right from the start
  gizmos() {                                                      // how far it sees
    screen.rect(-this.sight, -this.sight, this.sight * 2, this.sight * 2, '#41a6f630')
  }
}
```

- `preview()` draws the actor in the World page's list, on the maps and in the search (⌘P). An
  actor whose look comes from its scripts, or that draws nothing (a spawner), draws something else
  there: a sprite, an icon. Without `preview()`, the editor shows a dashed frame with its name:
  it never calls `draw()` by itself.
- `gizmos()` draws guides on the World page, over everything on the maps: a range, a zone, what
  sets a trap off. **Gizmos**, at the bottom left next to Links, shows or hides everyone's.
- Both draw with `screen`, around the actor as `draw()` does, each placed actor with the values its
  map sets. They run on an actor built without `create()`: links read null, time is 0, `x` and `y`
  are 0, and `use()` gives services built without `create()`. What they need must be declared, or
  set where its field is declared. One that throws shows in red, and the actor's card says why.
- An actor is clicked where its `preview()` draws, never on its gizmos: a range belongs in `gizmos()`.
  A preview is cut 128 pixels to each side of its feet, 192 above and 64 below; gizmos are never cut.
- They are inherited like any method: a class of the game's own that the others extend may hold a
  `preview()` for all of them.

## Declarations: the code declares, the editor sets

An actor's header declares what the editor can set, and nothing else is editable:

```ts
export default class Guard extends Actor.with({
  box: sprite('guard').box('solid'),   // the engine's box: walls stop it (not editable)
  face: sprite('guard'),           // a sprite, picked per placed guard
  speed: number(0.5),
  mode: oneOf('idle', 'patrol'),   // typed 'idle' | 'patrol', a dropdown in the editor
  post: place(),                   // Place | null
  door: link(Door),                // Door | null: another placed actor
  says: text('guard-halt'),        // a text of the Texts page, by its name
}) {
  body = animation(this.face)      // a plain field: sees the declared values already
  #facing = 1                      // its own state, never shown
}
```

| Helper | In the code | In the editor | In the map file |
| --- | --- | --- | --- |
| `number(d)` | `number` | a field | a number |
| `string(d)` | `string` | a field | a string |
| `text('name')` | the text's name | its words, and a list of the game's texts | a text's name |
| `flag(d)` | `boolean` | a switch | true or false |
| `place()` | `Place \| null` | an arrow, and Pick | `{ "map", "x", "y" }` |
| `oneOf('a', 'b')` | `'a' \| 'b'` | a dropdown | one of them (the default is the first) |
| `link(Type)` | `Type \| null` | Pick on the maps | the target's id |
| `sprite('name')` | `Sprite` | a sprite picker | a sprite's name |

**What an actor says** is a text of the game: the header and the map hold its name, and
`screen.viewer.text(this.says)` gives its words ([Texts](texts.md)). `text()` with no name is null
until a map picks one, for an actor that may say nothing. `string()` is any string, to use as the
game wants, on the screen too (`screen.text(this.label, …)`); for words a player reads, prefer
`text()`. One of a few words is better a `oneOf`, and a picture a `sprite`: they cannot be misspelled.

A class that extends another inherits its header and adds to it, the parent's first:
`class Boss extends Guard.with({ phase: number(1) })`. It may declare a parent's key again,
of the same kind, to change its default; another kind throws. `spawn`'s values are typed by
the header: only declared keys and the position.

A value is looked up in this order, the last one set winning:

```
the header's default  →  the placed actor (map)  →  spawn's values
```

- **World** page: the values of the actors selected, for them alone, in the map. A value
  set there has its name bright, the others quiet, with ↺ next to it under the pointer to clear it (the default comes back). A
  click on a row selects it, the one worked on.
- A default in the header is the one every actor has unless its map says otherwise: an AI or
  a reader checks the maps before trusting it, or reads the actor as it runs
  (`lucarne.actors()`). A value a map sets that the header does not declare, or of the wrong
  kind, or outside a `oneOf`, stops the game with an error naming the map and the variable;
  the editor shows it in red, to fix or remove.

## Places and links

A **place** is a point in the world that a placed actor leads to: where a door takes the
hero, a respawn point, a guard's next stop. A **link** is another placed actor: the door a
lever opens, the guard a bell calls. The header declares them, the World page sets them.

```ts
// actors/door.ts
export default class Door extends Actor.with({ to: place() }) {   // null until set
  enter(hero: Hero) { if (this.to) hero.place(this.to.x, this.to.y) }
}

// actors/lever.ts
export default class Lever extends Actor.with({ door: link(Door) }) {
  pull() { this.door?.open() }                                      // Door | null
}
```

- In the game, a place is `{ map, x, y }`, in world pixels, or `null` while it leads nowhere.
  A link is the target, or `null`: unset, or the target was removed. It is looked up on each
  read, so it never holds an actor removed. Links are only between placed actors: the code
  keeps spawned ones in plain fields.
- On the World page (in the Objects mode, with Select), a selected actor shows an **arrow** to where each of its
  places leads and to each of its links' targets, however far in the world. Dragging the end
  of a place's arrow sets it again; one leading nowhere yet has a ⊕ handle beside it, to drag
  the same way. Dropped on a spot, it snaps like an actor's feet (half tiles, or by the pixel
  with the magnet off); dropped on another actor, it lands on its feet. **⌥** while dropping
  on another actor with the same place (a door on a door) links them **both ways**: one undo.
- In the panel, a place's row says where it leads (`house · 40, 32`), a link's what it is
  (`door · house`): ↗ shows it, and **Pick** sets it with a click on the maps (Esc cancels),
  for every actor selected; a link can only pick an actor of its class. ↺ clears it.
- **Links**, at the bottom left next to the magnet, shows every arrow of the world at once,
  faintly: how the game's rooms connect. A place that leads to a map that is gone, or outside
  its map, and a link whose target was deleted, are drawn and named in red. Deleting an
  actor others link to is allowed: their links turn red.
- In the map file, a place is the map it leads into and a point from that map's top left,
  like an actor's feet: `"to": { "map": "house", "x": 40, "y": 32 }`. A link is the target's
  id: `"door": "p0q7m2c9"`. Moving a map keeps every arrow into it, renaming it follows, and
  resizing it from a corner too. A place in a map that is gone, or a link to an id no placed
  actor has (or to an actor of another class), stops the game with an error naming the map
  and the actor.
- Two maps that touch are open to each other already: walking from one into the other
  needs no door. A place is for rooms that are not side by side: inside a house, down a
  cave.
