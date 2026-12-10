# Lucarne

A pixel art game engine where you draw, compose, code and play in one place.

For now: the **pixel art editor**, the **world editor**, the **music editor** and the **sound editor**.

Every sprite of the game sits on one board, at the same scale, so you can check
that they look consistent and draw on any of them directly. In the same way, every map of
the game sits in one world, at its place.

## Running the editor

Install [Node.js](https://nodejs.org) (22 or later), then, in a terminal:

```bash
npx lucarne2d dev my-game
```

and open `http://localhost:5173`. That makes the folder `my-game` (if missing) and opens
the editor on it; `npx lucarne2d dev` alone opens the current folder. npx keeps the version
it downloaded first: `npx lucarne2d@latest dev my-game` takes the newest. Stop the editor
with Ctrl+C in the terminal.

To try the drawing, map, music and sound editors without installing anything, open
[the editor online](https://zachariemenetrier.github.io/lucarne/): it saves in the browser,
and cannot build a game's code.

Working on the engine itself, from a clone of this repository:

```bash
npm install
npm run dev -- ../my-game   # opens the editor on a game folder (created if missing)
```

Games live in their own folders (and their own repos), never inside this one.
The editor is reachable from this computer only: the iPad has its own storage, synced
through GitHub (below).

On macOS, Safari > File > Add to Dock on `localhost:5173` installs the editor as an app:
start `lucarne dev`, then open that app. The port stays 5173 (it never drifts to
another one), so the app always finds the server.

Other apps can change the game folder while the editor is open: an AI, git, the editor in
another window. The editor shows their changes as they come, and never writes over a change
it has not seen. When one comes in while you edit that same file, the file on disk wins: the
editor shows it, says so, and Undo (⌘Z) brings your change back.

Without the local server (iPad, installed version), the editor saves to the browser's
private file system (OPFS). On Mac, add `?storage=opfs` to the URL to force that mode.
OPFS requires HTTPS or localhost: on iPad, use the built version (`npm run build`,
`dist/` folder) served over HTTPS.

## Syncing with GitHub (iPad)

In the menu (top left), **Settings** takes a GitHub token, the game's repository
(`owner/name`), a branch and, if the game is not at the root, its folder in the repository.
Use a fine-grained token limited to that repository, with **Contents: Read and write**.
The token stays in the browser, on that device only.

When the editor works from the browser's storage, a sync button shows in the top bar.
It compares `game.json`, `palette.json`, `board.json`, `sprites/*`, `tiles/*`, `maps/*`,
`fonts/*`, `instruments/*`, `songs/*` and `sounds/*` on the device, on GitHub, and
as they were at the last sync: changes on one side follow that side, changes sent to
GitHub go out as one commit. A file (or sprite) changed on both sides is a conflict: the
editor asks which version to keep. On Mac with `lucarne dev`, use git in the game folder.

A sync costs few of the requests GitHub allows in an hour: the text files come by the
hundred, and what is sent is one request. Images and recordings come one request each,
only the ones that changed, so a first sync of a game of more than about 4,900 of them
stops at GitHub's limit: it says when to sync again, and goes on where it stopped.

## Building for the web

In the menu, on the Mac, **Build** makes the game's web build: `build/<folder>.zip` in the game
folder (`build/my-game.zip`), a page that plays the game and nothing else. Each build replaces
the one before (after asking), and **Show in Finder** selects it. `build/` keeps itself out of git (its own
`.gitignore`). A build reads the game folder as Play
does, after saving what the editor has not saved yet, and is refused while the code does not
build or has type errors.

On itch.io, create a project of kind **HTML**, upload the zip and tick **This file will be
played in the browser**. In the embed options, set the viewport the Build page gives (the game
times the largest whole number that fits itch's column) and tick the fullscreen button.

The zip holds `index.html` and `assets/` (the player: the engine and its instruments), then
`game/`: the game's files as they are in the folder (`game.json`, `palette.json`, `game.js`
and the editor's folders; not `board.json`, not the sources) and `game/files.json`, which lists
them. The page fills its window with the game, scaled by whole numbers with black bars, as Play
does, and nothing more: the game starts at once (its sound with the first key or touch, as the
browser wants), each launch has a fresh seed, saves are kept in that browser, and there is no
`window.lucarne`. Online play goes through the engine's meeting point, as in the editor: a
build plays with other copies of it, and with the editor holding the same game. It is served over HTTP (itch.io, any static host): opened from the
disk (`file://`), the browser refuses to read its files.

## Game files

```
my-game/
  game.json          { "columns": 20, "rows": 11, "tileSize": 16,    // every one optional
                       "tags": ["solid", "water"], "collide": [[0, 0], [0, 1]] }   // see "Boxes and tags"
  palette.json       { "colors": ["#1a1c2c", …], "shadows": { "#ffd4a3": "#ffaa5e", … } }
  board.json         where each sprite sits on the editor's board, and its color
  sprites/hero.png   sheet: the animation frames side by side, left to right
  sprites/hero.json  { "version": 1, "frameWidth": 16, "frameHeight": 16,
                       "frames": [{ "duration": 100 }],  // each may list its points and its boxes
                       "origin": { "x": 8, "y": 15 },    // a pixel; its top left if left out
                       "place": true }   // optional: placed on maps by itself (see "Placing sprites on maps")
  tiles/outdoor.png  a tileset: 8 tiles wide, whole rows of the tile size
  tiles/outdoor.json its format and frames (an autotile, see "Autotiles"), the boxes of its
                     tiles (see "Boxes and tags"), its tiles on a layer of their own (see
                     "Layers") and its animations (see "Animated tiles"), only when it has some
  maps/town.json     a map: its place in the world, its tiles, and the actors and sprites placed
                     on it (see "Maps")
  fonts/name.png     a font: its characters in white, 16 to a row, in a fixed order (see "Text and UI")
  fonts/name.license.txt   the font's license, when it has one
  instruments/lute.wav   an instrument of the game's own: one note, as it plays (16 kHz, 16-bit)
  instruments/lute.json  { "note": "C4", "volume": 4 }: the note it was recorded at (none: a
                         drum) and its volume in dB, each only when it has one
  instruments/snare.json { "volume": 6 } alone, with no .wav: the engine's snare's volume in this game
  songs/town.json    a song: its tempo, its time and its instruments' notes (see "Music")
  sounds/jump.json   a sound effect: how it is drawn and its settings (see "Sounds")
  actors/hero.ts     an actor: default export extends Actor; the name is the file's (see "Actors")
  services/menus.ts  a service: default export extends Service; the name is the file's (see "Services")
  services/game.ts   the game service (optional): its draw() is the ground, its ui() the one UI render
  code/**/*.ts       plain helpers (functions, scripts, constants): nothing here is special
  tsconfig.json      written by `lucarne dev`, never edited (see "Checking the code")
  lucarne.d.ts       written by `lucarne dev`, never edited: the types of what the game imports
  game.js            built from actors/, services/ and code/ by `lucarne dev`: commit it, never edit it
```

In actors/ and services/, the class is named after its file in PascalCase (`hero.ts` gives
`Hero`, `big-slime.ts` gives `BigSlime`), and a file name starts with a letter: the build
refuses anything else (see "Checking the code"). tsconfig.json and lucarne.d.ts are written
again each time `lucarne dev` starts, so they always match the engine; commit them too, so an
AI or an editor in a fresh clone type-checks without running anything.

Every change is saved automatically, about 0.4 s after the last stroke.

## Playing

**Play**, at the right of the top bar (⌘↵), plays the game in the editor. Esc pauses and resumes, ■ goes back
to the editor. The arrows move, the letters under the left hand are the pad's buttons, and
gamepads, fingers and the mouse work too (see "Input"). The play bar shows how long an update and a frame take (an update
has 16.7 ms), the seed of this Play, the game's type errors when it has some, and a **Saves**
menu (see "Saves"). A game whose updates take longer than 16.7 ms slows down rather than
stutter: each frame still shows one update, and the time that could not be caught up is dropped.

A game is made of **actors**, things in the world (one file each in `actors/`), and
**services**, its singletons: global state and behavior (one file each in `services/`).
Nothing runs on its own but `create()`, `draw()` and `ui()`: what runs over time is a
**script**, a `function*` that yields what it waits for.

```ts
// actors/hero.ts
import { Actor, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'

export default class Hero extends Actor.with({ box: sprite('hero').box('solid'), speed: number(1.25) }) {
  create() {                                      // once, in the world, its values set
    camera.follow(this)
    this.start(this.control())
  }

  *control(): Script {                            // a script: the only way to run over time
    for (;;) {
      this.move(input.x * this.speed, input.y * this.speed)
      yield wait()                                // the next update
    }
  }

  draw() { screen.sprite(sprite('hero')) }        // around itself: its origin on its feet
}
```

```ts
// services/game.ts (optional)
import { Service, screen } from 'lucarne'

export default class Game extends Service {
  draw() { screen.clear('#1a1c2c') }              // the ground, under the maps and actors
  ui() { screen.text('♥ 3', 4, 4, '#f4f4f4') }    // the one UI render, over everything (see "Text and UI")
}
```

The game's code says what it does; `game.json` says what it is, and the editor writes it
(**Settings**, in the menu). `columns` and `rows` are the screen, in tiles (20 × 11 unless
set): with 16-pixel tiles, the game's resolution is 320 × 176. Counted in tiles, the screen
always holds whole tiles, so the smallest map is exactly one screen. Every display shows
exactly that much of the world: the engine scales it up by the largest whole number that
fits (×6 for 320 × 176 on a 1080p screen, ×12 on 4K) and fills the rest with black bars.
The game never chooses the scale, and never needs to know it (`screen.width` and
`screen.height` give the resolution in game pixels, from the top of the game's code on).

Game code has no `async`, no `await`, no `Math.random`, no timers and no DOM: one notion of
"later" exists, a script. The build refuses the rest (see "Checking the code").

### Actors

An actor is one file, `actors/<name>.ts`: a class that extends `Actor` as the default
export. The name is the file's (lowercase, `-` and `_`): maps place an actor by it. A class
in `code/` that extends `Actor` is an actor that is never placed (it can be spawned).

- Its **header**, `Actor.with({ … })`, declares what the editor can set (see "Declarations").
  Its plain fields are its own state: never shown, never set by maps or `spawn`.
- `create()` runs once, in the world, with its values set: what a constructor would do. Scripts
  start there. There is no `update()`: TypeScript refuses one, and so does the engine.
- `draw()` draws the actor **around itself**: (0, 0) is where it is, and a sprite drawn at
  (0, 0) puts its origin pixel there (set the origin between a character's feet). Actors
  are drawn from the top of the world down, by `y`: the lower one is in front. An actor
  without `draw()` draws nothing. `draw()` runs once after each update, for the actors near a
  player's camera: what it draws is recorded, and every displayed frame paints it between the
  last two updates (motion stays smooth at 120 Hz). That recording is what a guest online is
  sent.
- `spawn(Hero, { x: 160, y: 90, speed: 2 })` creates one, with its position and declared
  values only; never `new`, which throws. `create()` has run when `spawn` returns, and the
  scripts it started have run to their first `yield`.
- `this.start(script)` starts a script owned by the actor (see "Scripts").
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
  one of this actor's `blade` areas (see "Areas: hits and hurts").
- `this.id` is a placed actor's permanent id (null for one spawned), `this.map` the name of
  the map under its feet (null outside every map).
- An actor has a box when its header gives it one, usually a sprite's (see "Boxes and
  tags"). The walls and the other actors' boxes whose tags collide with its own stop it;
  without one, it goes through everything.
- Something that only stands there (a table, a tree) is no actor: a map places its sprite
  directly, with no code (see "Placing sprites on maps").
- An actor draws only itself: the UI is the game service's `ui()` (see "Text and UI").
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
  (see "Camera").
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
`draw` only draws: changing the game there throws (see "What may run where").

### Declarations: the code declares, the editor sets

An actor's header declares what the editor can set, and nothing else is editable:

```ts
export default class Guard extends Actor.with({
  box: sprite('guard').box('solid'),   // the engine's box: walls stop it (not editable)
  face: sprite('guard'),           // a sprite, picked per placed guard
  speed: number(0.5),
  mode: oneOf('idle', 'patrol'),   // typed 'idle' | 'patrol', a dropdown in the editor
  post: place(),                   // Place | null
  door: link(Door),                // Door | null: another placed actor
}) {
  body = animation(this.face)      // a plain field: sees the declared values already
  #facing = 1                      // its own state, never shown
}
```

| Helper | In the code | In the editor | In the map file |
| --- | --- | --- | --- |
| `number(d)` | `number` | a field | a number |
| `text(d)` | `string` | a field | a string |
| `flag(d)` | `boolean` | a switch | true or false |
| `lines(...d)` | `string[]` | lines of text | a list of strings |
| `place()` | `Place \| null` | an arrow, and Pick | `{ "map", "x", "y" }` |
| `oneOf('a', 'b')` | `'a' \| 'b'` | a dropdown | one of them (the default is the first) |
| `link(Type)` | `Type \| null` | Pick on the maps | the target's id |
| `sprite('name')` | `Sprite` | a sprite picker | a sprite's name |

A class that extends another inherits its header and adds to it, the parent's first:
`class Boss extends Guard.with({ phase: number(1) })`. It may declare a parent's key again,
of the same kind, to change its default; another kind throws. `spawn`'s values are typed by
the header: only declared keys and the position.

A value is looked up in this order, the last one set winning:

```
the header's default  →  the placed actor (map)  →  spawn's values
```

- **World** page: the values of the actors selected, for them alone, in the map. A value
  set there has its name in bold, with ↺ next to it to clear it (the default comes back). A
  click on a row selects it, the one worked on.
- A default in the header is the one every actor has unless its map says otherwise: an AI or
  a reader checks the maps before trusting it, or reads the actor as it runs
  (`lucarne.actors()`). A value a map sets that the header does not declare, or of the wrong
  kind, or outside a `oneOf`, stops the game with an error naming the map and the variable;
  the editor shows it in red, to fix or remove.

### Places and links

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
- On the World page (with Select), a selected actor shows an **arrow** to where each of its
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

### Camera

`camera.x` and `camera.y` are the world position at the top left of the screen: (0, 0)
until the game moves the camera. Each player has their own (`player.camera`, see "Players");
`camera` is player 1's. `camera.follow(actor)` keeps an actor in the middle of the
screen; the camera moves at the end of each update, so it shows where the actor ended up.
Positions are rounded to display pixels once, relative to the camera, so a followed actor
stays perfectly still while the world scrolls behind it.

`camera.map` is the name of the map the camera is in (the followed actor's map: the room the
player is in), and `camera.moved` a signal emitted when it changes (not when a game starts).
With `actor.map`, they are how an actor decides to rest:

```ts
*patrol(): Script {
  for (;;) {
    yield until(() => this.map === camera.map)   // asleep until the player enters this room
    yield* walkTo(this, this.post)
    yield wait(120)
  }
}
```

### Sprites

A sprite, in the code, is a **picture**: one frame of a sprite's art, at a place, maybe
mirrored. It never plays by itself and never changes: `at()` gives the same frame elsewhere.
Drawing it is one call, its origin pixel where it is placed, around the actor drawing it.

```ts
screen.sprite(sprite('chest'))                       // frame 0, its origin on the actor's feet
screen.sprite(sprite('chest', 1))                    // frame 1 (from 0; one it has)
screen.sprite(sprite('hero').at(0, -4, true))        // 4 pixels higher, mirrored (facing west)
screen.sprite(this.body.sprite)                      // what an animation shows now, where it is
screen.panel(sprite('panel'), 8, 8, 120, 40)         // a box of any size
```

- `sprite(name, frame?)` is that frame (0 if left out), at (0, 0), not mirrored: the same
  value each time. `s.at(x, y, flipX?)` is the same frame with its origin on (x, y), mirrored
  around its origin pixel when `flipX` (not if left out). `s.frame`, `s.x`, `s.y`, `s.flipX`
  say which and where; `s.name`, `s.width`, `s.height`, `s.origin`, `s.frames` and
  `s.durations` are its art's.
- What plays over time is an animation (see "Animation"): a coin that spins keeps one in a
  field. A sprite drawn by itself shows its frame, always.
- `s.box(tag)` and `s.point(name)` read what is drawn on its frame, placed and mirrored as
  the picture is (see "Boxes and tags", "Points").

`screen.panel` draws a sprite's frame at any size by stretching its middle row and middle
column: a window frame drawn once fits any text.

Positions are in game pixels and may have decimals. Actors are drawn on the display's own
pixels: a whole number puts them on the game's pixel grid, a fraction places them between
its pixels, so a hero running at 1.5 pixels per update moves smoothly instead of stepping
2, 1, 2, 1. The art is never resampled: a sprite's pixels stay whole squares.

Before the game's code runs, the editor saves what is not saved yet and loads every sprite
and font of the game folder, so `sprite()` and `font()` work anywhere, even at the top of
a file (and in an actor's header).

### Animation

What plays over time is an **animation**: a clock, what it plays, and where. Actors have no
built-in animation: an actor that plays keeps one in a field.

```ts
export default class Hero extends Actor.with({ box: sprite('hero-idle').box('solid') }) {
  body = animation(sprite('hero-idle'))

  *attack(): Script {
    yield this.body.play(sprite('hero-attack'))          // until it has played once
    this.body.play(sprite('hero-idle'))                  // switch: no wait
  }

  *walk(): Script {
    for (;;) {
      if (input.x) this.body.flipX = input.x < 0         // where it is: x, y, flipX
      yield this.body.shows(1, sprite('hero-walk'))     // a foot lands: frame 1 begins
      footstep.play()
    }
  }

  draw() {
    screen.sprite(this.body.sprite)                       // the frame it shows, where it is
    screen.sprite(sprite('hat', this.body.frame).at(0, -6))   // a layer that follows it
  }
}
```

- `animation(s, { speed })` plays `s` in a loop, on the clock of whoever makes it (a field,
  `create()`, a script): an actor's holds still while that actor is frozen; a service's always
  plays. At the top of a file it throws: make it in a field or a method.
- `anim.sprite` is the frame it shows now, where it is: a sprite like any other, drawn with
  `screen.sprite(anim.sprite)`, its boxes and points those of that frame. `anim.frame` is that
  frame (from 0), computed from how long it has played and the durations drawn in the
  editor: never advanced by an update, so `draw()` reads it without changing anything.
- `anim.x`, `anim.y` and `anim.flipX` are where it is, around its owner (an actor's feet): (0,
  0), not mirrored, at first. Set them in scripts, like everything that changes.
- `anim.play(s)` plays another sprite from its first frame; with the sprite playing already
  it does nothing (calling it every update is fine). Yielded, it waits until `s` has played
  once (with the sprite playing already: until the end of the pass under way), or until
  another `play()` replaces it (then the next update). The animation keeps looping after.
- `anim.shows(n, s?)` waits until frame `n` (of `s`, when given) begins. Frame starts are
  found from how far it played, so a frame shorter than an update is never missed.
- `anim.speed`: 1 normal, 2 twice as fast, 0 holds the frame. Changing it never makes the
  animation jump, and waits scale with it.

### Points

A sprite can hold others: a sword in a hand, a hat on a head. A **point** is a named pixel
of a sprite, placed on each frame, where the game attaches another sprite: its origin goes
on the point. A hat is then drawn once, and sits on every frame of every body that has a
`hat` point, however it is animated.

```ts
draw() {
  screen.sprite(this.body.sprite)
  const head = this.body.sprite.point('hat')            // at the frame the body shows, where it is
  screen.sprite(this.hat.at(head.x, head.y))            // the hat's origin on it
}
```

- Points are placed in the sprite's card, on the Pixels page: **+** names one (`hand`, a
  word, as the code writes it), and its first click on the sprite places it on every frame.
  Choosing its row then places it on the frame shown: where it was on the frame before shows
  faintly, to move it along as the frames are drawn. The chosen row's trash deletes it from
  every frame; a double click on its name renames it.
- Every frame has every point: a frame added takes them where they were.
- `s.point(name)` gives `{ x, y }` on the sprite's frame, around what draws it, as
  everything drawn around an actor is: relative to the origin, moved by where the sprite is
  placed, at `-x` when it is mirrored. A name the sprite has no point for throws, naming the
  ones it has.
- The engine only says where a point is. What is drawn there, in front or behind, mirrored or
  not, is the game's code: a chain (a body, its head, the head's hat) is each sprite drawn
  on the point of the one before.
- In `sprites/<name>.json`, each frame lists its points in the frame's pixels:
  `{ "duration": 100, "points": { "hand": { "x": 12, "y": 9 } } }`.

### Shadows

A shadow is drawn with the **shade** ink: the half dark swatch next to the palette, or S.
It is saved as black at half opacity, so other tools show a shadow too (any pixel neither
opaque nor empty is shade, as the game reads it). Sprites and tiles both cast them; nothing
to write in the code.

The game does not draw shade half black: what lies under it takes its color's **shadow**, a
color of the palette picked for each color, so the screen keeps to the palette's colors and
each hue darkens along its own ramp. Every swatch shows its shadow as a band along its
bottom; a color's dialog (the pencil above the palette, then the color) picks it, among the
palette's colors, the color itself to leave it as it is. A new color starts with a guess, kept
until another is picked: of the palette's colors darker than it, the closest to it (in a
ramp, the one just below). A color not in the palette (`screen.clear` with any hex color)
gets that guess too. The shadows are saved in `palette.json`, by color; a plain list of
colors, as other tools write it, has them all guessed. On the board, shade shows the board
color's shadow.

Shadows fall on the **ground**: what the game service's `draw` and the maps draw, the tiles of
the shadow's own layer and the layers under it (see "Layers"). They never darken an actor, and two that overlap make one shadow, not a darker one. A tree's shadow is shade
pixels on the tree's sprite, around its foot: the hero walks through it without being
darkened. The ground is drawn again, darker, from the same pictures: `screen.clear` and
`screen.rect` with a hex color are darkened too, any other CSS color stays as it is. In the
game service's `ui`, and on the World page's pictures of actors, shade shows as saved, half black.
(How it is drawn, on a 2D canvas, and what it costs: `runtime/shade.ts`.)

### Maps

The whole game sits in one world. Each map (`maps/<name>.json`) has its place in it, and the
engine draws every map itself, layer by layer (see "Layers"), from the tilesets in `tiles/`: there is
nothing to write in the code. A door to another map is an actor with a place, where it
leads (see "Places").

- `tileSize` (`game.json`, 16 unless set) is the size of a tile, for the whole game. It
  cannot change once a map or a tileset exists (64 at most).
- A tileset is made in one of three formats, chosen in **New tileset** and never changed
  (see "Autotiles"): **Tiles**, placed one by one, always 8 tiles wide and growing only in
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
- A cell holds **one tile per layer** (see "Layers"): grass, a flower over it, a roof above
  the actors. Painting a tile replaces the one of its layer in that cell and leaves the others.
- A tileset may have **animations** (see "Animated tiles"), and an autotile tileset plays its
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

### Layers

Everything is drawn on a **layer**, and the game makes its own: water, ground, details,
roofs. Each layer is drawn in turn, from the bottom: first its tiles, then its actors and the
sprites placed on it, from the top of the world down (by their feet). A roof is a layer above
the actors'. A game that made none has one, `main`, and everything is on it.

- **Nothing paints on a layer by choice.** A tile is on the layer its tileset gives it, the
  same in every map, set with the **Layer tool** (U): choose a layer in the tileset's card,
  then click a tile, or drag over tiles. Painting a tile then puts it on its layer. An
  animation is on its first frame's, an autotile's tiles all on one (a click moves them all).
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
  bridge. `lucarne dev` writes the game's layers into its `lucarne.d.ts`, so a misspelled one
  is a type error; `lucarne.actors()` shows each actor's.
- **Layers are only drawing.** A wall on any layer stops what its tag collides with (see
  "Boxes and tags"): a walker under a bridge passes its railings by their tag, not their layer.
- A **shadow** falls on the ground and on the tiles of its own layer and the layers under
  it, never on an actor (see "Shadows"): a roof above the hero covers the hero's shadow.
- `tiles/<name>.json` lists the tiles on a layer of their own (the others are on the default
  one): `"layers": [{ "column": 1, "row": 4, "layer": "roofs" }]`. An older tileset's tiles
  "above the actors" go on a layer `above`, which the editor adds to the game's, on top.

### Animated tiles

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

### Autotiles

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

### The world page

The world page shows the whole world, every map at its place, with the tools over the maps,
and on the right the palette, then the maps listed under it.

- **The maps**, at the bottom right, as the other pages list theirs, at a fixed height
  that scrolls: one row each, with how many actors and sprites it holds; ▸ lists them
  under it, an actor that draws nothing (a spawner) included. A click on a map's row
  selects that map (the Map tool takes over), a click on an actor's or a sprite's row that
  one (Select takes over; Shift adds it). What is selected on the maps is lit in the list
  too: its map opens and the list scrolls to it. A map's ⋮ renames, duplicates or deletes
  it; an actor's or a sprite's ⋮ duplicates or deletes it. **+** makes a map one screen
  big, in free space.
- **The tools** float over the maps, top left, always the same six: Select (V), the
  pencil (B), the eraser (E), Fill (G), the eyedropper (I) and the Map tool (M).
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
  other layers stay, grass filled under flowers keeps them.
- **The eraser** takes away the tiles of the layer chosen in its bar over the maps, or of
  **All layers**, which empties the cells ([ and ] go down and up the bar). Nothing else ever
  chooses a layer. With a layer chosen, the other layers fade: what it would take away is
  what shows. Painting, the eyedropper picks the top tile under it (an animation, an
  autotile, or a tile as it is turned); taken again on the same cell, the one under it.
- Out of the Tiles tab, the eyedropper picks what is in front: an actor, a sprite (as it is
  turned), else the tile. The palette shows it, and the pencil takes it.
- **The actors and sprites selected** show in a card over the maps, bottom right, only while
  some are: the actors' values, the sprites' turns. Duplicate and Delete there do what ⌘D
  and Delete do; × (or Esc) selects nothing.
- **The Map tool** moves maps: a press on a map selects it and a drag moves it, whatever
  is on it; the corners of the map selected resize it. With the other tools a map never
  moves, so it is never dragged by accident. A map selected has no card: it has nothing to
  set. Delete deletes it (asked first). Duplicate (⌘D) copies it with its tiles, actors and
  sprites, one tile away from it on its right: touching, the game would walk from one into
  the other. Places leading into the map itself lead into the copy. Maps snap to whole
  tiles, stop against each other, and never get smaller than one screen.

### Placing actors on maps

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

### Placing sprites on maps

A table, a tree, a bookshelf: what only stands there is its sprite, placed on the map. It
needs no code: everything it is belongs to its art, as a tile's does.

- It is drawn among the actors, from the top of the world down by `y`, like them: the hero
  walks behind the bookshelf and in front of it. At the same `y`, the actor is in front. An
  animated sprite plays, its shadow falls on the ground.
- Its **boxes**, drawn on the sprite's first frame (its card's **Boxes**), are walls, like a
  tile's: the actors whose tag collides with theirs stop against them (a pond's `water` box
  stops walkers, not flyers; see "Boxes and tags"). A sprite without one (a rug) is walked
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
  them with the actors (see "Placing actors on maps"). Undo covers it all.
- A sprite belongs to the map that holds its origin pixel, and moves with it.
- Renaming a sprite renames it in every map; a sprite placed on a map cannot be deleted
  until it is erased from it. A map that places a sprite the game does not have stops the
  game with an error naming the map and the sprite.

In the map file, after the actors, a placed sprite is its name and where its origin is, in
game pixels from the map's top left corner, then its turn when it has one (the same numbers
as a tile's 4th, see "Maps": `5` is mirrored, then a quarter turn):

```json
  "sprites": [
    { "sprite": "bookshelf", "x": 72, "y": 48 },
    { "sprite": "chair", "x": 96, "y": 48, "turn": 4 }
  ]
```

### Boxes and tags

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
  has not throws: `lucarne dev` writes the game's tags into its `lucarne.d.ts`, so a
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
  "Placing sprites on maps"), and everything **outside the maps**, which stops every box:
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

### Areas: hits and hurts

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

### Text and UI

```ts
screen.text('Bonjour !', 8, 8, '#f4f4f4')                 // in the game's font
screen.text(long, 8, 8, '#f4f4f4', { width: 120 })        // wrapped at 120 pixels
font().measure('Bonjour !')                               // { width, height }
```

Text is stamped from the font's own pixels: the browser never draws it, so it is as crisp
as the sprites, on every device. There is no font in the engine: a game that writes brings
its own, in `fonts/`. With one font there, `font()` and `screen.text` use it; with several,
name one: `font('small')`.

A font is only its image, `fonts/<name>.png`, and it sits on the board with the sprites, in
the **Fonts** tab of the list. Every font has the same characters in the same cells:
ASCII, Latin-1 (French accents among them) and a few more (`Œ œ € … ' " – ← ↑ → ↓ ♥`), 16
to a row. An empty cell shows faintly which character it is for; under the font being
edited, a line is written with it. Draw a character in its cell, in any color (text takes
the color the game writes it in), and it is in the font:

- a character starts at its first column of ink, and the next one starts one pixel after
  its last: redraw a letter wider and the text makes room for it;
- a line is one cell high, a space half a cell wide;
- a character the font does not have (its cell is empty) is written as `?`.

**+** makes a font: blank, with cells of 8 × 8 pixels (drag a corner to change the size
of every cell), or a copy of a preset, each shown writing a line. The presets are free
pixel fonts that are the editor's, not the engine's (`editor/fonts/`): picking one copies
it into the game's `fonts/` with its license, to use or redraw.
They are [m5x7](https://managore.itch.io/m5x7) by Daniel Linssen (CC0: nothing asked)
and [Tiny5](https://github.com/Gissio/font_tiny5) (SIL Open Font License: free, the license
travels with it). **Import…**, in the same window, takes a pixel font file (.ttf, .otf, .woff)
together with its license file: it finds the size the font is drawn for and reads it pixel
by pixel. A font that is not made of pixels comes out as it can, to be fixed by hand.

The UI is the game's own code: the engine has no dialogue box, no menu and no HUD, since
every game wants them differently. It gives what a game cannot write itself:

- **`ui()`** of the game service (`services/game.ts`) draws the UI on the screen itself, over
  the world, in screen pixels, after every update, for each player, from what the game is now. It is the
  one UI render: other services expose their drawing as ordinary methods it calls, back to
  front, so the order of the UI is the order of the calls. It only draws.
- **Scripts** change values; `ui()` shows them (see "Scripts").
- **Freezing** stops actors behind a menu, as the game decides (see "Freezing").

```ts
// services/dialogue.ts: the game's dialogue, as it wants it
import { Service, game, press, screen, sprite, wait, type Script, type ScriptHandle } from 'lucarne'

export default class Dialogue extends Service {
  text = ''
  shown = 0

  say(...lines: string[]): ScriptHandle { return this.start(this.show(lines)) }

  *show(lines: string[]): Script {
    game.frozen = true                             // the world waits for the whole conversation
    try {
      for (const line of lines) {
        this.text = line
        for (this.shown = 0; this.shown < line.length; this.shown += 0.5) yield wait()
        yield press('south')
      }
    } finally {
      this.text = ''
      game.frozen = false
    }
  }

  render() {                                       // called by the game service's ui()
    if (!this.text) return
    screen.panel(sprite('panel'), 4, 120, 312, 52)
    screen.text(this.text.slice(0, this.shown), 12, 128, '#f4f4f4', { width: 296 })
  }
}

// actors/villager.ts
*talk(): Script {
  yield use(Dialogue).say('Want a sword?', 'Here.')   // the villager freezes; the dialogue runs
}
```

### Services

A service is a singleton of the game: its global state and behavior (an inventory, the
dialogue, the title screen, the save points). One file each, `services/<name>.ts`, its
default export extending `Service`, reached by class with `use()`: typed, never null, the
same instance everywhere.

```ts
// services/inventory.ts
import { Service, signal } from 'lucarne'

export default class Inventory extends Service {
  coins = 0
  changed = signal()
  add(n: number) { this.coins += n; this.changed.emit() }
}

// actors/chest.ts
import Inventory from '../services/inventory'
export default class Chest extends Actor {
  inventory = use(Inventory)                       // in a field or a method, never at the top of a file
  open() { this.inventory.add(10) }
}
```

- When a game starts, every service is built, in file-name order (a `use()` met in a field
  builds the other first; two that use each other while built throw), then each one's
  `create()` runs, in the same order, before any placed actor exists. A service that needs
  actors waits for them in a script.
- Each Play and each `game.restart()` builds them anew: nothing survives but the saves.
- A service has no position and is not in the world: `find` and `actorsIn` never see one. It
  has no `update()` and no `remove()`; what it does over time is a script it starts.
- **A service is never frozen**: its scripts run while the actors are (`game.frozen`), and its
  `wait(n)` counts every update. What should stop with the actors (a poison timer) belongs to
  an actor.
- Only `services/game.ts` draws: its `draw()` is the ground, through the camera, under the
  maps (shadows fall on it); its `ui()` the UI. Another service
  that defines `draw()` or `ui()` is refused. Without `services/game.ts`, the ground is the
  maps alone and there is no UI.
- A class in `code/` that extends `Service` is a build error: services live in `services/`.

### Input

What a player does, as the game reads it: a controller's buttons, and pointers on the
screen. The game never sees a key, a gamepad or an event.

The controller is a SNES pad, the same for every game: a D-pad, four face buttons, two
shoulders, select and start, all digital. The face buttons are named by where they are, not by
the letter printed on them, which differs between pads.

| Button | Keyboard (physical keys) | Gamepad | Xbox | PlayStation | Nintendo |
| --- | --- | --- | --- | --- | --- |
| `left` `right` `up` `down` | arrows | D-pad, left stick | | | |
| `south` | Z | bottom face button | A | ✕ | B |
| `east` | X | right face button | B | ○ | A |
| `west` | A | left face button | X | □ | Y |
| `north` | S | top face button | Y | △ | X |
| `l` `r` | Q, W | bumpers and triggers | LB/LT, RB/RT | L1/L2, R1/R2 | L/ZL, R/ZR |
| `select` | Shift | back | View | Create | − |
| `start` | Enter | start | Menu | Options | + |

- The keys are places, not letters: on AZERTY they are W X / Q S / A Z. The left hand is on the
  buttons, laid out as a pad's (shoulders on top), the right hand on the arrows. Esc is the
  editor's pause.
- Every gamepad plays for the machine's player (one player per machine, see "Players"). A stick
  presses a direction past halfway: there is no analog value, so a game plays the same with
  keys, a pad or the touch controls it draws.
- `input.x` and `input.y` are -1, 0 or 1. `input.down(button)` holds,
  `input.pressed(button)` is true for the update it was pressed in (a tap quicker than an update
  still counts).
- `input.device` is what the player used last: `'keyboard'`, `'xbox'`, `'playstation'`,
  `'nintendo'`, `'gamepad'` (a pad not recognised), `'touch'` or `'mouse'`. A game draws its
  prompts from it ("Press A" is `east` on a Nintendo pad, `south` on an Xbox one) and shows its
  touch controls on `'touch'`. A press changes it, a mouse that only moves does not. Before
  anything is pressed, it is `'touch'` on a touch screen without a mouse, `'keyboard'` elsewhere.

**Pointers** are the fingers on the screen and the mouse: `input.pointers`, in the order they
came, each with `x` and `y` (on the screen, in game pixels: `ui()`'s coordinates), `down`,
`pressed` and `released` (one update each), and `id`. A pointer is the same object for as
long as it touches. The mouse is there whenever it is over the screen, pressing or not (to
hover); its left button presses. A finger is there while it touches, and for the update it is
lifted (`released`).

Nothing is touchable on its own: the engine never decides what a touch means. A button is
where the game drew it, and the code that draws it and the script that waits for it read the
same rectangle. What is under a finger in the world is found with the camera and `actorsIn()`:

```ts
// code/menu.ts
export const PLAY = { x: 120, y: 90, width: 80, height: 16 }
export const inside = (p: Pointer, r: ScreenArea) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height

// services/game.ts
ui() {
  const over = screen.viewer.input.pointers.some((p) => inside(p, PLAY))   // hover
  screen.panel(sprite(over ? 'button-lit' : 'button'), PLAY.x, PLAY.y, PLAY.width, PLAY.height)
}
*title(): Script {
  yield* tap(PLAY)                   // a touch or a click in PLAY, taken: nothing else sees it
  this.start(this.play())
}

// in an actor's script: a tap in the world, a finger wide
const p = yield* tap()
const near = { x: camera.x + p.x - 4, y: camera.y + p.y - 4, width: 8, height: 8 }
const chest = actorsIn(near, Chest)[0]
while (p.down) yield wait()          // the same pointer, until it is lifted (a drag follows p.x, p.y)
```

- `yield* tap(area)` waits for a touch or a click that starts in that rectangle of the screen
  (or anywhere, `tap()`) and gives its pointer. Like `press`, it takes it: `pointer.pressed` is
  false for everything else, so the tap that turns a dialogue's page does not also walk the
  hero there. `yield* player.tap(area)` waits for one player's.
- A finger covers about 20 game pixels on a phone: make what is tapped that large.
- Touch controls (a D-pad and buttons drawn on the screen) are the game's: drawn in `ui()` when
  `input.device` is `'touch'`, and turned into buttons by a script with `input.hold`. A game
  without them is not played with fingers alone.

`input.hold(...buttons)` holds buttons for the next update, as if the player held them too. A
game's own controls press the same buttons as the keyboard and the pads, so `press()`,
`input.pressed` and everything that reads buttons work with them unchanged. They are held for
one update: a script holds them on every update they stay held, and they are let go when it
stops. Changing the game, it works in scripts and `create()`, not in `draw()` or `ui()`.

```ts
// services/touch.ts: a touch pad of the game's own, drawn by its ui()
*read(): Script {
  for (;;) {
    for (const player of players) {
      for (const p of player.input.pointers) {
        if (p.down && inside(p, A)) player.input.hold('east')
        if (p.down && inside(p, LEFT)) player.input.hold('left')
      }
    }
    yield wait()
  }
}
```
- Each player's pointers are their own, in their screen's pixels (online too): in the world,
  through their `player.camera`.

### Scripts

A script is a `function*` started with `start()`: the only way game code runs over time. It
belongs to the actor or the service whose `start()` was called, whoever calls it
(`hero.start(walkTo(hero, 120, 80))` from a door's script is the hero's).

```ts
create() { this.start(this.patrol()) }              // with the (): a running script
*patrol(): Script {
  for (;;) {                                        // every update: a loop with yield wait()
    yield until(() => this.map === camera.map)
    this.move(1, 0)
    yield wait()
  }
}
```

| Yield | Resumes at the start of the update… |
| --- | --- |
| `wait(n)` | …n updates later (n a whole number, 1 or more; `wait()` the next update). An actor's script counts only the updates in which it ran, not the ones it spent frozen. |
| `press(button)` | …in which that button is newly pressed, after the wait started (the press that started a conversation never skips its first line). The script takes the press. |
| `yield* tap(area)` | …in which a finger touches, or the mouse clicks, in that area of the screen (or anywhere, `tap()`), after the wait started; gives that pointer. The script takes the tap (see "Input"). |
| `until(fn)` | …at which `fn()` is true, checked at the script's turn from the next update on (even if true already). `fn` only reads. |
| a signal | …after its next `emit()`, which wakes it once, at the next update. |
| a script's handle | …after that script ended (returned, stopped, its owner removed). |
| `anim.play(s)`, `anim.shows(n)` | …see "Animation". |
| `yield* sub()`, or `yield sub()` | Runs `sub` inside the same script; its return value is the result. |

- **Exact timing.** Every waiting script resumes at the start of an update, one at a time,
  in the order it started waiting, and runs to its next `yield`. Scripts waiting for a press
  or a tap go first and take it: one press does one thing, so other scripts and `input.pressed`
  (`pointer.pressed`) don't see it (`input.down` is still true). What a script does is part of that update: an actor it
  moves is drawn on the way, one it places jumps there with the camera. So a script moves the
  same way on every display, and when an AI steps the game.
- **No same-update reactions.** A signal emitted or a condition made true during an update
  wakes its waiters at the start of the next one: a chain A → B → C takes three updates.
  What must happen together is a direct call (`enemy.hurt(3)` calls `this.die()`); signals
  are for reactions that may wait an update. `emit()` carries no value: events say that
  something happened, the state says what.
- A started script runs at once, inside `start()`, until its first `yield`: code after
  `start()` sees what it set up. `start()` returns a handle: `handle.done`, `handle.stop()`
  (its `finally` blocks run now), and it can be yielded.
- Removing an actor stops its scripts, `finally` blocks run; a `finally` block cannot wait.
  An error thrown by a script stops the game, naming its owner (`guard k3f9a2x1`, `service
  dialogue`), the function and the line, and the seed.
- A field followed by a `function*` needs a `;` (`pick = 0;`): without it, the `*` multiplies
  the field (`0 * choose()`). The build says so.

### Freezing

There is no pause in the engine: a game freezes what it wants frozen, and decides for whom.
With players online, one player's menu must not stop the others' game.

```ts
villager.frozen = true          // this actor stands still in time
game.frozen = true              // every actor, the ones spawned meanwhile too
```

- A frozen actor's scripts don't run (they keep their place), its `wait(n)` does not count,
  its animations hold their frame. It is still drawn, still solid, found by queries, and a
  service (or another actor's script) can still move, place or remove it: a cutscene. Its
  scripts occupy nothing while it is frozen (see "Areas: hits and hurts").
- An actor runs when neither its own `frozen` nor `game.frozen` is set. Turning `game.frozen`
  off never touches an actor's own: the villager frozen during a conversation stays frozen.
- Services are never frozen: a menu's script goes on while the world waits behind it.
- A freeze is plain state: set it back in a `finally`, so that a conversation cut short
  never leaves the world frozen. It takes effect at once: a script frozen during an update
  is skipped from then on.
- Frozen actors start no sounds; what plays goes on. Only the editor's own pause (Esc) stops
  the whole game, for every player, and every sound.
- `lucarne.actors()` shows `frozen: true` on a frozen actor; `lucarne.step` says
  `frozen` for `game.frozen`.

### Players

Every player has their own machine and their own screen: one player per machine, at most 8.
Player 1 is the person at the machine running the game; the others join online (see
"Online"). The game has no networking code: a player who joins is simply there.

```ts
// services/game.ts
import { Service, joined, left, screen, spawn, type Script } from 'lucarne'
import Hero from '../actors/hero'

export default class Game extends Service {
  create() {
    this.start(this.welcome())
  }

  *welcome(): Script {
    for (;;) {
      const player = yield* joined()          // the next player who joined
      const hero = spawn(Hero, { x: 40, y: 96 })
      hero.player = player                    // the hero reads player.input
      player.camera.follow(hero)
    }
  }

  ui() {
    screen.text(`P${screen.viewer.number}`, 4, 4, '#f4f4f4')   // each player's own UI
  }
}
```

- `players` lists the players in the game now, by number, player 1 first. A game for one
  player never reads it: `input` and `camera` are player 1's.
- `yield* joined()` waits for the next player who joins and gives them, once (one script
  usually waits, in a loop); `yield* left()` the next who leaves. Player 1 never joins nor
  leaves: they are there from the start (`players[0]`). A player who leaves before the game
  took them from `joined()` is never heard of.
- `game.restart()` keeps the players online: the fresh game sees them join again, in number
  order.
- `player.number` is 1 to 8: the smallest free one when they joined, theirs until they leave.
  `player.id` is who they are, the same each time they play from their machine.
- `player.input` is their buttons and pointers (`x`, `y`, `down`, `pressed`, `pointers`,
  `device`, `hold`), `yield player.press(button)` waits for their press, `yield* player.tap(area)` for
  their tap; `player.camera` what their screen shows; `player.music` what they
  hear (see "Music"); `player.play(sound)` a sound for them alone; `player.volume` how loud
  they hear it all (see "Volume").
- Each player sees their own screen: the actors near their camera, and `ui()`, drawn once for
  each player. `screen.viewer`, in `draw()` and `ui()`, is the player it is drawn for; an
  actor's `draw()` that reads it is drawn once per player (a marker over your own hero).
  Anywhere else it throws: what the game does never depends on who looks.
- Each player's things are the game's to keep: in its saves, under their id
  (`saves.write(\`player-${player.id}\`, …)`), they are there when that player comes back.

### Online

Playing together online needs no networking code in the game: the host runs the only copy of
the game, and each guest's machine shows what the host sends it (each player's picture, see
"Players"), and sends its buttons back. The guest's machine runs none of the game's code
meanwhile: it paints those pictures with its own copy of the game's sprites, fonts and maps,
and plays the sounds and music it is told, by name. So joining works at any time, a guest's
bad connection only ever hurts that guest, and a game for one player plays online as it is.

What the engine does not do is the game's screens around it: hosting, a code to give,
joining, saying why a visit ended. Every game wants them differently, so they are its own
code, on these building blocks:

```ts
// services/online.ts: the game's own menu
*host(): Script {
  this.code = yield* net.host()               // 'KXQRA': 5 letters, no I or O, to give to friends
}

*join(code: string): Script {
  try {
    yield* net.join(code)                     // on success, this machine shows the host's game
  } catch (err) {
    this.message = (err as Error).message     // no game with that code, another version, full…
  }
}
```

- `yield* net.host()` opens the game to guests and gives its code, once the meeting point has
  one; guests join as players until the game stops or `net.close()` (the code stops working,
  the players stay). `net.code` is the code while it works: null after `net.close()`, and when
  the meeting point forgot the room (the host's page was hidden a long while). Hosting again
  then gives a new code, and the players online stay.
- `yield* net.join(code)` joins the game hosted under that code: this machine's own game stops,
  and the script never goes on. It throws when it cannot, saying why for a person to read: no
  game with that code, another version of the game (both copies must be the same: code, sprites,
  maps, sounds, songs and instruments, compared by their files when going online), full (8
  players), or no connection (the host's game did not answer, or the two networks do not let
  the machines connect directly: nothing relays a game). Stopping the script that joins (a
  "cancel" in the game's menu) cancels the join, as does a restart: this machine keeps its game.
- `net.leave(player)` sends a guest away (a "leave" in their menu, which their own UI shows):
  their machine goes back to its own game. A player added with `lucarne.join()` just leaves, one
  who left already is left alone, and player 1 throws: it is the machine running the game.
- A guest hears each sound and song with the picture it goes with, not when it arrived.
- When a visit ends (the host stopped, sent this guest away, or the connection was lost), the
  guest's game starts again from scratch, and `net.ended` says why: `'closed'` (a goodbye) or
  `'lost'` (nothing from the host for 5 seconds, or the connection failed); null when it never
  joined. The guest's saves are its own: a game keeps what a guest carries in the host's saves,
  under their `player.id`. Two windows of one machine (trying a game online at one Mac) share
  its id: the later one to join is told apart as `<id>-2`.
- When the host restarts (`game.restart()`), the guests stay and join again. When the host
  stops, every guest goes back to its own game.
- A guest whose buttons stop coming for a quarter of a second (their page hidden, a failing
  connection) holds nothing: a hero never keeps walking on its own.
- The editor's pause (Esc) on the host stops the game for everyone; the guests stay. The host's
  window must stay visible: a hidden page gets no frames, and the editor pauses it. A guest the
  host hears nothing from for 10 seconds is let go (a hidden guest's page still keeps in touch).

The game goes straight between the two browsers (WebRTC: a reliable channel for hello, goodbye
and whole pictures, one that never resends for the rest of the pictures and the buttons). Each
picture is sent as text, sprites by name, and only what changed since the last one the guest
confirmed (or the last whole one): a few hundred bytes per update for a room with a few actors.
A guest paints the pictures on a steady clock of its own, a little behind them, so that motion
stays smooth when they arrive unevenly (`runtime/playout.ts`). The play bar shows the code,
the guests and the bytes sent per update; on a guest, how far behind it paints.

The **meeting point** is where a host gets its code and a guest finds the host
(`server/meet.mjs`): only the first messages go through it. There is one, online
(`MEETING_POINT` in `runtime/webrtc.ts`, see "Development"), and every game meets there: in the
editor, on the Mac or the iPad, and in web builds, which play with the editor when they hold the
same game. A game never chooses another. Playing online needs the internet, even for two windows
on one Mac.

### Saves

The engine stores saves; what goes in one, when to save, slots and menus are the game's.

```ts
saves.write('slot1', { version: 1, coins: 12, opened: ['k3f9a2x1'], at: { x: 40, y: 96 } })
saves.read('slot1')      // that value (a copy), or null
saves.list()             // ['settings', 'slot1'], sorted
saves.remove('slot1')
```

- A key (text, 1 to 64 characters) and a JSON value, nothing else: `write` throws on what
  would not come back the same (a function, `undefined`, `NaN`, a cycle, an object of a
  class; an actor says "save the actor's id, not the actor"), or on more than 1 MB.
- Synchronous: every save is loaded before the game's code runs. `write` and `remove` change
  memory now and are kept in the background, a key at a time (a write cut short leaves the
  one before). A store that fails (full, denied) does not stop the game: the play bar says so.
- Kept in the browser (IndexedDB, one store per game), never in the game folder, never
  synced; they survive Play, ■, reloads and restarts. The play bar's **Saves** menu lists
  them, each deletable, with **Clear all**.
- Saving works in scripts, `create()` and the methods they call; reading anywhere.

### Randomness

`random()` gives a number from 0 to 1 (never 1) from the engine's seeded generator; integers
in a range and picking from a list are the game's one-liners. `Math.random` is a build error.
Each Play seeds it anew (the seed is in the play bar and under every error);
`?play&seed=42` and `lucarne.play({ seed: 42 })` fix it: the same seed plays the same game.
`random.state` (four whole numbers) can be saved and set back, for the same loot after a
load. `random()` in `draw()`, `ui()` or an `until` condition throws: drawing never changes
the sequence.

### Starting again

`game.restart()`, in a script, does what ■ then ▶ do, without leaving the game: every actor,
service and script is thrown away (without their `finally` blocks), the game's code is
imported anew (its top-level values too), and the game starts as at first. Saves stay. Going
back to the title is always a restart, so the title and loading always run on a fresh world,
and loading only applies differences:

```ts
// services/title.ts
export default class Title extends Service {
  create() { this.start(this.menu()) }      // every Play and every restart begins here
  *menu(): Script {
    game.frozen = true                      // the world waits behind the title
    try {
      const pick = yield* use(Menus).choose(['New game', 'Continue'])
      if (pick === 1) use(Progress).load()  // opens the chests saved as open, places the hero
    } finally {
      game.frozen = false                   // play starts
    }
  }
}
```

### What may run where

The engine knows what it is doing, and refuses what would make a game behave differently
depending on how often it is drawn, at the line that does it:

| Operation | Allowed | Elsewhere |
| --- | --- | --- |
| `spawn`, `remove`, `move`, `place`, `occupy`, setting `x`, `y`, `box`, `frozen`, `game.frozen`, `player.music`, `player.volume`, `sound.play()`, `start()`, `emit()`, `saves.write` | in `create()`, scripts and what they call | throws in `draw()`, `ui()`, an `until` condition, at the top of a file |
| `screen.viewer` | in `draw()` and `ui()` | throws |
| `game.restart()` | in a script, once the game has started | throws |
| `wait()`, `press()`, `until()` | in a script | throws |
| `random()` | everywhere but `draw()`, `ui()`, `until` conditions | throws |
| `use()`, `animation()` | in fields and methods | throws at the top of a file |

The top of a file may define constants, load sprites, sounds and fonts, and declare
functions: it runs before the world exists.

### Checking the code

`lucarne dev` builds `game.js` whenever a file of `actors/`, `services/` or `code/` changes,
and again just before playing, then checks it, in three layers that each block:

1. **The rules** (`server/rules.mjs`), with `file:line:col`: no `async`, `await` or
   `for await`; no `Math.random`, `Date`, `performance`, `setTimeout`, `setInterval`,
   `requestAnimationFrame`, `queueMicrotask`, `Promise`, `fetch`, `XMLHttpRequest`,
   `WebSocket`, `window`, `document`, `globalThis`, `localStorage`, `sessionStorage` or
   `indexedDB` (unless the file declares its own); no endless loop (`for (;;)`, `while
   (true)`) whose body never yields, breaks out, returns or throws; services in
   `services/`, actors in `actors/`, each its default export; classes named after their files.
2. **The build** itself (imports that resolve, syntax).
3. **`tsc`**, TypeScript 7, against `lucarne.d.ts` and the game's `tsconfig.json` (no DOM: a
   game cannot reach the browser). A type error builds, but blocks Play: ▶ and ⌘↵ show the
   errors instead, and so do `?play`, `lucarne.play()` and `lucarne.step()`.

Errors show in the editor (the Code page's panel, the play screen) and in the terminal. The
iPad plays the committed `game.js` and checks nothing: a game with type errors never plays on
the Mac, so it is never committed that way.

### Music

Songs are notes, played by recorded instruments: no synthesis, no effects, no settings.
The **Music** page (after World) makes them. It works like the pixel editor: the tools on the
left (pencil, eraser, select), the song in the middle, and on the right the song's
**instruments** (what is painted with, like the palette) and the **songs** (like the sprites).

- **The grid** is time from left to right, in sixteenth notes (a line at every beat, a
  stronger one at every bar, one at every sixteenth once zoomed in), and the notes from
  bottom to top, along a piano on its side: the black keys' rows a little darker, a line
  under every C, which is named. A note starts and lasts a whole number of sixteenths. There
  is no key and no scale: every note is there. A click on a key plays it.
- **A song has each instrument once**, and each one a color. + adds one: a click on a name
  plays it, as often as wanted, and Add takes it; one already in the song can't be picked.
  **Replace…** in an instrument's menu plays its notes with another. Every instrument is on
  the grid: the selected one filled with its color, the others faint and outlined in theirs
  behind it (they are edited by picking them in the list; hovering one there outlines its
  notes in its color). The speaker on an instrument's row mutes it while the song is edited
  (the game always plays every instrument). Several notes at once are a chord,
  but an instrument never covers itself: when a note starts while the same pitch still
  sounds there, the earlier one stops, as a string struck again starts over. A drum (an
  instrument without a note) has no pitch: it is a row of hits, under the notes, named in its color on the left.
- **Accompany** (in an instrument's menu) writes chords under the song for that instrument,
  replacing its notes (one undo). It finds the song's key, then a chord every half bar (every
  bar in 3/4) among the key's chords: the one whose notes sound the longest there, a note on
  the beat counting more. Each other instrument (not the drums) has one vote, whatever its
  number of notes: an accompaniment written before reinforces the melody it follows, without
  drowning a melody changed since (Accompany it again). A near tie keeps the chord before.
  The instrument decides how the chords are played, under the melody (the instrument that
  plays highest): held (a bow, a breath), the chord held, or its root if the instrument is
  low (recorded under C4); struck or plucked, an arpeggio in eighths, or the root on the
  chord's first beat and the fifth on the others if it is low. They are notes like any
  other, to change by hand.
- **The pencil** places a note of the length last used (drag to make it longer); a click on a
  note selects it (⇧ adds one or takes it away), dragging its body moves the notes selected,
  its end lengthens it. On a drum's row, a click places or takes away a hit. **Select** draws
  a box, or picks notes the same way: the arrows move the notes (⇧: a bar, an octave),
  ⌘C, ⌘X, ⌘V (where playing starts), ⌘D, Delete. A click on a note's name plays it.
- **Singing** (the ● button under the grid, or R) writes a melody without placing each note:
  a popup counts in with a click at the song's tempo (two bars at 120, at least 4 seconds,
  the time a microphone takes to wake up), then keeps the beat while you sing. Done (Enter,
  Space or R) turns the whole take into notes of the selected instrument, its first beat on the
  marker where playing starts. They replace what was there up to the last note sung
  (singing a passage again is how it is fixed) and come selected, to be moved if they
  landed a little off. Each note is a stretch of voice on one semitone, rounded to the
  nearest one after taking out how sharp or flat the whole take is; a slide into a note is
  that note, and a dip or a consonant ("doo doo", "frère") starts a new one. The take is
  then cleaned onto the sixteenth grid: moved by how late it was sung (the microphone's
  delay and the singer's, which the browser does not tell), following a singer who hurries
  or drags; a note is held over a breath up to the next; a single step glued to a note
  beside it is part of it. On a drum, each attack (a clap, "ts", "k") is a hit. The take is one undo;
  Escape cancels it. The notes stay in the octave sung: ⇧↑ moves them an octave. Humming
  tracks better than words. The browser only gives the microphone on localhost or https.
- **Bars** are selected by dragging across the ruler: a section, every instrument at once.
  ⌘C, ⌘X, ⌘V (where playing starts), ⌘D, Delete act on the whole section; dragging it in the
  ruler, or ← →, moves it by bars. A section pasted, duplicated or moved replaces what was on
  the bars it lands on. A click in the grid or on a note goes back to selecting notes.
- **The flag** (▾ in the ruler) is always on the start of a bar: a click on a bar puts it there,
  and selecting bars puts it on the first one. **+** at the right end of its bar (of the bars
  selected; shown while the pointer is on the ruler, or bars are selected) adds an empty bar right after it and pushes the rest of the song right; **−** takes its
  bar (the bars selected) out and pulls the rest left. Keys: I and ⇧Delete.
- **The selection bar** floats over the grid with the select tool, or while bars are
  selected, as on the Pixels page: Copy, Cut, Paste, Duplicate, Clear, and Done (Enter),
  which lets the selection go.
- **The song loops** while it is painted (Space, or Play under the grid), and a note plays as
  it is placed. The ruler on top shows the bars. Play plays from the flag: the whole song in a loop, or only the bars selected.
  Play again stops, and the flag stays where it was, to hear the same passage again. **Stop** (■, or Enter with nothing
  selected) goes back to the beginning with nothing selected, to hear the song from its start.
  A song ends with the bar of its last note: it grows as it is painted. It has two
  settings, under the grid: its **tempo**, in quarter notes per minute (bpm, 120 unless set),
  and its **time**: 4/4 (bars of 16 sixteenths, the default), 3/4 (12 sixteenths in 3
  beats) or 6/8 (12 sixteenths in 2 beats). The time only says where the bars and beats
  fall: changing it moves no note and changes no speed.

```json
{
  "tempo": 90,
  "time": "6/8",
  "instruments": {
    "harp": [[0, "C5", 4], [4, "E5", 2], [6, "G5", 2]],
    "bass-drum": [[0], [8]]
  }
}
```

Each instrument is a key, in the order they are listed, with its notes. A note is
`[step, pitch, length]` in sixteenths, `[step]` on a drum. The tempo is written
only when it is not 120, the time only when it is not 4/4.

**An instrument is the recording of one note.** The engine plays it, and does nothing else:

1. A note plays the recording from its start, faster or slower for its pitch.
2. When the note ends, it fades out in a tenth of a second.
3. If the note lasts longer than the recording, its last 5 waves repeat: a steady tone.

Every instrument sounds as loud as the others: when it is loaded, the engine measures its
first quarter of a second and turns it up or down to the same level, so a drum's short hit
is heard next to a held flute. Its file is not changed. Then its **volume** turns it up or
down, from −12 to +12 dB, for what the measure misses (a hit covered by held notes, a low
sound heard less), set by ear in its `.json`, for every song of the game. The editor has
no control for it: the engine's instruments come with theirs, and a game's own recording
is imported at its level. A game's volume for one of the engine's is a `.json` alone in
`instruments/`.
A song that would go past full volume is turned down as a whole, every instrument by the
same amount.

Every instrument plays at 16 kHz, 16-bit: soft like an old console, without its grit. The engine has twenty,
usable by name in every game (`runtime/instruments/`, from the University of Iowa's
Musical Instrument Samples and VSCO 2 Community Edition, see `SOURCES.md`): winds (flute,
alto-flute, oboe, bassoon, horn, trumpet, organ), strings (violin, viola, cello,
cello-pizzicato, harp), struck (bells, marimba) and drums (bass-drum, tenor-drum, snare,
tambourine, triangle, claves). **Import an instrument…** (in the instrument
list) turns any recording of one note into one of the game's (`instruments/<name>.wav`):
it starts at the note, is cut before the player stops (a held sound, whose end then
repeats) or once it has died out (a strike, a pluck), is tuned exactly to its note, and is
stored at 16 kHz, 16-bit. It reads uncompressed WAV files (whole numbers or floating point,
any number of channels) and refuses compressed ones. Its `.json` holds that note; without one, it is a drum. A game's
instrument with the name of a built-in one replaces it in that game.

A game plays its songs for each player, by name:

```ts
import { players, song } from 'lucarne'

players[0].music = song('forest')            // songs/forest.json; a wrong name fails here
for (const p of players) p.music = song('boss')   // everyone
hero.player.music = null                     // silence for that hero's player
```

- **Each player hears their own**: a guest in the forest hears the forest while the host is in
  town. A game for one player sets `players[0].music`.
- One song at a time, looping. Setting the song already playing changes nothing (setting it
  every update is fine); another one fades the old one out quickly and starts from its
  beginning.
- The editor's pause (Esc) silences it, and it goes on where it was; ■ stops it.
- The first time a song is heard, it starts a moment late (a few tenths of a second): it is
  made then, in the background, so that the game never stops for it. It is kept for the next
  times, also after ■ and ▶, until the song or one of its instruments changes.
- The music plays 9 dB under the sounds (6, and 3 that a sound in the middle loses by being
  placed left or right): a song plays all the time, a sound for a moment, and at the same
  level the music would cover them.

### Sounds

Sound effects are drawn, not recorded: a jump, a coin or an explosion is a shape in time.
The **Sounds** page (after Music) makes them: the tools on the left, the sound in the
middle with Play under it (Space), its settings and the game's sounds on the right.

- **The grid** is 24 columns of time by 24 rows of pitch, at most one pixel per column. The
  rows are a pentatonic scale (no wrong note), from C2 at the bottom to G6, a lighter row at
  every C. **The pencil** places pixels (a click on one, or the right button, erases), **the
  eraser** takes them away, and **volume** sets how loud each column is, as bars: from
  the loudest at the top down to 40 dB under it. A pixel plays as it is placed.
- **The settings** are for the whole sound, and changing one plays it. **Texture**, its
  source. Held ones join neighbouring pixels in one line: Soft (a sine), Retro (a triangle),
  Buzz (hum, insects, motors, buzzers), Voice (grunts to squeaks: the pitch is the size of the
  creature, a louder column opens its mouth), Sparkle (magic: small bells around the note),
  Stream (running water: a rush with droplets over it), Creak (stick and slip: low a slow
  door creak or a ratchet, high a squeal), Noise (footsteps, explosions), Wind (howling when
  loud, whooshes), Fire (bursts of crackles over a low, lapping roar, a whoomph where a line
  begins, a sizzle up high) and Rustle (leaves, paper, gravel). For the grainy ones (Sparkle, Stream, Fire, Rustle) a louder
  column is also denser. Struck ones make every pixel a hit: Pluck, Twang (a bowstring, a
  spring's boing), Glass, Metal, Wood, Click, Water (a drop), Slime (squishes, mud) and Bird
  (chirps; with glide, one call along the line). **Grit** (Clean, Warm, Crunchy). **Glide**
  slides the pitch from pixel to pixel (a struck sound bends rather than being struck again).
  Then the sliders: **Speed**, how long a column lasts (Blink 1/60 s, Fast 1/30, Mid 1/20,
  Slow 1/12). **Echo**, from Off to Huge. **Ring**: a struck texture rings shorter or longer,
  a held one is cut shorter (dry) or gets a tail. **Volume**, the whole sound's, from the
  loudest down to 40 dB under it: the columns' volumes only set how loud each is next to the
  others. The two icons at the top of the panel act on the whole drawing: **Random** (the die)
  makes one up, **Clear** (the broom) takes the pixels away. Undo and redo are ⌘Z, ⇧⌘Z.
- **Loop**, next to Play (L), plays the sound over and over, as a game can, and goes on as
  you change it. It is how the editor plays, not part of the sound. A loop is as long as the
  drawing, to its last pixel (empty columns at the start are its pause), several times over
  if it is shorter than 2 s and varies. What rings past its end, its ring and its echo, goes
  on into the next time round, as in a room: there is no seam. A line drawn from the first
  column to the last goes round without starting again.

```json
{
  "texture": "retro",
  "grit": "crunchy",
  "pitch": [19, 19, 21, 21, 21, 21, 21, 21, 21],
  "volume": [23, 23, 23, 22, 20, 17, 13, 9, 5]
}
```

The texture, then each setting only when it is not the default (`"speed": "fast"`, `"grit":
"clean"`, `"glide": false`, `"echo": "off"`, `"ring": "normal"`, `"level": 23`, the volume), each column's row up to the
last pixel (`null`: empty), and its volume (0 to 23) only when one is not the loudest.

The engine makes the sound from that file, and it sounds like the music: mono, 16 kHz,
16-bit. It varies a little each time it is made (a struck pitch, noise), so repeats are not
identical. A game has only its own sounds, the ones in its `sounds/` folder. **+** next to
Sounds names a new one and picks what it starts from: empty, or one of 39 presets (coin,
jump, laser, bomb, footstep, water-drop, door-creak, campfire, birdsong, grunt…), each played when pressed. A preset is copied
into the game; the presets themselves are the editor's (`editor/sounds/`).

A game plays a sound by its name, as it draws a sprite:

```ts
import { Actor, input, sound, wait, type Script } from 'lucarne'

const jump = sound('jump')            // sounds/jump.json; a wrong name fails here

export default class Hero extends Actor {
  create() { this.start(this.control()) }
  *control(): Script {
    for (;;) {
      if (input.pressed('south')) jump.play(this)    // at the hero
      yield wait()
    }
  }
}
```

Where it plays is the only thing a play says:

```ts
jump.play()                   // everyone hears it, centered: a sound of the UI
jump.play(this)               // at this actor, following it while it rings
jump.play({ x: 40, y: 96 })   // at a point of the world
player.play(jump)             // only that player hears it
```

How loud it is and how it sounds are in the file. The engine decides the rest:

- **Each player hears from their own screen**: a sound anywhere on it is at full volume,
  placed left or right by where it is (never all in one ear); beyond the edge it fades, to
  silence half a screen further; up and down count as distance only. A sound in another map
  than the player's camera is not heard.
- **A sound played again while it still rings starts over** for that player (the earlier one
  stops, without a click), as a string struck again does in the music: picking up coins in a row never piles
  up into something louder. Different sounds play together.
- **Repeats are not identical**: each sound is made four times (the first when the game
  starts, the others right after, in the background), and a play picks one that was not the
  last.
- **Freezing never stops a sound**: frozen actors only start none. The editor's own pause
  (Esc) and ■ stop every sound. A sound plays in a script or `create()`, never in `draw()`.
  Sounds wait for the first key or touch when the game was opened without one (`?play`): a
  browser plays nothing before.

### Volume

Each player hears the game at their own volume: all of it, the music, and the sounds, each
from 0 (silent) to 1 (as made, where each starts).

```ts
player.volume.all = 0.8
player.volume.music = 0.5      // half way down
player.volume.sounds = 0
```

- **The steps are even to the ear**: 0.5 is half way down a slider, 20 dB under 1, as the
  Sounds page's volumes (40 dB from 1 to just above 0). A game's slider of ten steps sets
  0, 0.1, … 1.
- **A guest hears theirs on their own machine**: their options menu, drawn by the host's game,
  sets their `player.volume`, and the host sends it with their picture.
- **Nothing remembers it**: a fresh game starts at 1. A game with a volume setting keeps it
  in its saves and sets it again when it starts, or when a player joins, under their id:

```ts
// The game service.
create() {
  const v = saves.read('volume') as { music: number; sounds: number } | null
  if (v) Object.assign(players[0].volume, v)
}
```

- The editor's Music and Sounds pages play at full volume, whatever a game set: what is made
  there is heard as it is.
- **The engine never lets it crackle**: past full scale (two sounds at their peak, or a sound
  over a loud passage of a song), the whole sound is turned down for a moment, only then.

### Driving a game from a script

`?play` at the end of the editor's address opens straight into the game (`?play&seed=42`
with that seed). In play mode, `window.lucarne` drives it, one update at a time, the same way
every time, even with the page hidden (what an AI uses to test a game). Sounds played during
`step` are not heard (many updates run at once): `step` lists them instead. When the game
fails, `step` stops at that update and rejects with the game's error, a script's too; while
the code has type errors, `step` and `play` reject with them.

```js
await lucarne.step(60, ['right'])   // 60 updates with "right" held, then shows the result
                                    // → { ticks, frozen, actors, sounds: ['jump'] }: the sounds played, not heard
await lucarne.step(60, { 1: ['right'], 2: ['south'] })    // each player's buttons
await lucarne.step(1, { pointers: [{ x: 40, y: 20 }] })    // a finger at (40, 20) on the screen: a tap
                                    // (down: false hovers, as the mouse; a list keeps each pointer's id
                                    //  by its place, so steps that move it drag; device 'touch')
await lucarne.step(1, { buttons: ['east'], device: 'nintendo' })   // what input.device says
lucarne.join()                // a player joins, as a guest online would: their number (2 to 8)
lucarne.leave(2)              // player 2 leaves
lucarne.players()             // [{ number: 1, id, camera: { x, y, map }, music: 'forest' }, …]
lucarne.heard(2)              // the sounds player 2 heard during the last steps
lucarne.online()              // { role: 'host' | 'guest' | null, code, guests, bytes, behind }: bytes per update, a guest's buffer (ms)
lucarne.actors()              // [{ actor: 'hero', id: 'k3f9a2x1', map: 'town', x: 267, y: 120, speed: 1.25,
                              //    body: { sprite: 'hero-walk', frame: 2, speed: 1 }, box: { …, tag: 'solid' }, … }]
lucarne.boxes()               // [{ actor: 'slime', id, kind: 'box' | 'area', tag: 'hurt', x, y, width, height }]:
                              //    the physics boxes, then the areas the last update occupied, in the world
lucarne.services()            // { inventory: { coins: 3, items: ['key'], changed: 'signal' }, … }
lucarne.ui()                  // the text on player 1's screen: ['♥ 3', 'Want a sword?']
lucarne.scripts()             // what each script waits on: [{ by: 'service dialogue', waiting: 'press south' }]
lucarne.saves()               // { slot1: { … } }: lucarne.saves.set(key, value), .remove(key), .clear()
lucarne.seed()                // the seed of this Play
await lucarne.play({ seed })  // the game again from scratch, with that seed (a fresh one without)
lucarne.typeErrors()          // [{ file, line, col, message }] from the last type check ([] on iPad)
lucarne.camera()              // { x: 96, y: 0, map: 'town' }
await lucarne.picture()       // the frame at game resolution, as a PNG data URL ({ player: 2 }: theirs)
lucarne.timings()             // milliseconds per update, per drawing, per frame
```

An actor shows its declared values, then its plain fields that have a JSON form (an actor as
`{ actor, id }`, an animation as `{ sprite, frame, speed }` and where it is when it moved, a
box as `{ x, y, width, height, tag }`, a signal as `"signal"`); `wait` in `scripts()` says the
updates left. In play mode, the **Boxes** button draws the boxes over the game: physics boxes
outlined, areas filled, in their tag's color.

If the game has no file in `actors/`, `services/` or `code/` yet, ▶ says so, and
where to write the first actor.

The iPad has no server: it plays the `game.js` it gets from GitHub, with the sprites as they
are on the iPad. Code is written on the Mac (the Code page, or any other editor); sprites can
be changed on either.

### The Code page

On the Mac, **Code** (last in the switch) writes the game's code inside the editor, with
TypeScript 7's own language server: the compiler that blocks Play, so the page and the build
never disagree.

- On the right, the files: **Services**, **Actors**, **Code** (with its folders), each with
  **+**. A new actor or service holds only its class, named after the file
  (`export default class BigSlime extends Actor {}`); a new file of `code/` is empty.
- In the middle, the open file: completion (the engine and the game's own classes), types on
  hover, signature help, errors underlined as you type, go to definition (⌘-click, F12; into
  `lucarne.d.ts` too, read only), find references (⇧F12), rename a symbol everywhere (F2),
  comment (⌘/), format (⇧⌥F: 2 spaces, no semicolons, never automatic). Each file keeps its
  own undo while the editor is open.
- Over it, the build: Building…, Ready, or how many errors; under it, every error (the
  rules', the build's, tsc's), each a link to its place.
- Saved like everything else, about 0.4 s after the last keystroke; ⌘S only saves now, ⌘↵
  plays. A file changed by another app (an AI, git) reloads in place, cursor kept; one changed
  while typed in is as on disk, and ⌘Z brings back what was typed.
- **Rename** (⋮ on a row) renames the file and its class together, every import and every
  use, and an actor in every map that places it. **Delete** asks first (an actor still placed
  says how many times; those places show red). Both are undone with ⌘Z in the list.
- **⌘P** opens any file by name, from any page. An error of the running game links to its
  place in the game's files (the build keeps `game.js`'s source map in memory), and so does
  an actor's picture that fails on the World page; there, **Code** opens the actors selected.

## Controls

| Action | Keyboard / mouse | iPad |
| --- | --- | --- |
| Pencil, eraser, fill, eyedropper | B, E, G, I | toolbar |
| Brush size of the pencil and of the eraser (1 to 4, each its own) | [ and ] | tool options |
| Symmetry, for the pencil and the eraser | Y | tool options |
| The pencil puts down the color, or shades darker or lighter | D: shading or the color again; ⌥ while drawing: shading the other way | tool options |
| Line, rectangle, ellipse | L, R, C; ⇧R, ⇧C filled (⇧ while dragging: snap angle, square, circle) | toolbar; outline or filled in the tool options |
| Onion skin, while the animation panel is open | N (opens the panel) | animation panel |
| Origin, on a sprite (its top left until moved): click a pixel | O | its card |
| A box, chosen in its card's Boxes: on a sprite, drag to draw it on the frame shown; on a tileset, click a tile to cover it, drag to draw part of it; click in a box to take it off | | its card |
| A layer, chosen in a tileset's card: click a tile to put it on that layer, drag to do the same to every tile crossed (an autotile's tiles all go together) | U | its card |
| An animation, chosen in a tileset's card: click a tile to add it as the next frame | | its card |
| Select | M; drag inside to move, ⌥ + drag to copy | selection bar |
| Move a sprite on the board | V, or drag its name with any tool | same |
| Zoom in on a sprite | double-click its name (or the sprite, with V) | double tap |
| Palette colors 1 to 9, shade (shadows) | 1 … 9, S | |
| Undo / redo | ⌘Z / ⇧⌘Z | two- / three-finger tap |
| Copy, cut, paste, select all | ⌘C, ⌘X, ⌘V, ⌘A | selection bar |
| Flip, rotate 90° clockwise | ⇧H, ⇧V, ⇧T (selection or whole image; a turned selection keeps its center, and floats until Done if it sticks out) | selection bar |
| Link the copies of the selection (below); Done ends it | F; Esc | Copies, in the selection bar |
| Zoom | trackpad pinch, ⌥ + wheel, + / − | two-finger pinch |
| Pan | wheel, space + drag, middle button | two-finger drag |
| Show every sprite, grid, checkerboard, see-through shade | 0, # | buttons at the bottom left of the canvas |
| Board color, saved with the game | swatch at the bottom left of the canvas | same |

With a pen, only the pen draws: fingers and the palm leave no marks.

**Tool options**, beside the tools at the top left of the canvas, show only what the tool in
hand can be set to, so most tools show none:
- The pencil and the eraser have a size each, 1 to 4 pixels across: one button shows it,
  drawn as the pixels it covers, and opens the four sizes. A size is a disc, so thick
  strokes are as thick on a diagonal. The pencil stays thin while
  the eraser is wide. A larger area is selected and cleared (Delete).
- **Symmetry** draws mirrored, left and right, across the middle of a sprite's frame, of
  each tile of a tileset and of each character of a font; a dashed line marks the middle.
- The pencil at 1 pixel is always **pixel-perfect**: where a stroke turns a corner, the
  corner pixel is taken back, so freehand lines stay one pixel thin. A click puts down any
  pixel.
- The pencil puts down the **Color** (its dropdown, beside symmetry, says which), or shades: **Darker** changes each color it goes over
  into its shadow (the palette's, as the shade ink uses), **Lighter** into the color it is
  the shadow of (the closest, when several share it). A pixel changes once a stroke, however
  often it is gone over; empty pixels and shade stay as they are. Shading is drawn as the
  pencil draws, at its size and mirrored with symmetry, so a broad shadow is one stroke.
  Picking a color puts the color down again.
- The rectangle and the **ellipse** draw their outline or filled. While dragging, their
  size shows above the pointer: an exact circle without ⇧, on an iPad.

**Onion skin**, beside the speed in the animation panel, shows the frame before (the last
one, under the first), faint, under the frame drawn, while the panel is open: closed, the
image is drawn as it is.

The brush sizes and onion skin are kept by the browser; symmetry is off when the editor opens.

**Linked copies**: the same pixels, wherever they are on the board, drawn in once. Select a
hat in one frame and the selection bar says how many copies of it there are (**Copies 12**):
in every frame of every sprite, tileset and font, each pixel the same as in the selection,
empty ones included (nothing is behind a sprite on the board). F (or Copies) links them: the
board dims but for the copies, each sprite shows a frame that has one, and in the frames
strip a dot marks the frames with one, the others dimmed (the hat is not the same there:
fix them by hand). Every drawing tool then draws in a copy, any one on the board, and
nowhere else; each copy changes with each pixel, and one undo takes back a stroke in all of
them. With Select, a click on a copy leaves it out (dashed) or brings it back; a click
elsewhere starts a new selection. Delete clears every copy. Esc, Done or F lets them go:
nothing about the link is saved. A selection links at least 16 pixels of more than one
color, as fewer, or one color, are found everywhere by chance. Changing the frames of a
linked sprite (adding, deleting, moving one) or its size ends the link; flipping, turning,
cutting and pasting wait for Done.

**The list**, on the right under the palette, has three tabs: **Sprites**, **Tilesets**
and **Fonts**, one kind of image at a time; **+** makes one of the kind shown. It follows
the image being drawn: picking a tileset on the board shows the Tilesets tab, its row lit.

**Tilesets** have their own tab in the list. They sit on the board and are drawn like
sprites, with their tile grid shown; a plain one is 8 tiles wide, adds or removes rows from
a bottom corner (the maps point to its tiles by row), and has no frames (its animations are
its own, see "Animated tiles"); an autotile is 4 × 4 tiles, its template shown faintly over
it, never resized, and may have frames (see "Autotiles"). While a box is chosen, the tiles'
boxes and the boxes of each sprite's frame shown appear in their tag's color, hatched for
the one being drawn, outlined for the others; with the Layer tool, the tiles on a layer of
their own are marked with its place from the bottom, those on the layer chosen tinted in
blue; with the Animation tool, the tiles of the animation chosen are marked with their
frames' numbers.

**The image's card**, small, over the canvas at the bottom right, shows the image being
drawn as a sheet: its name and size, then its settings, a row each: **Animation**, a toggle
button that shows or hides the panel of its frames and their speed under the canvas (A),
saying how many frames there are; a sprite's **Origin**, where it is (X and Y) and a button that
takes the Origin tool to click it on the sprite (O); its **Place on maps** switch, and once
placed on maps its **Layer**, picked from the game's. Then
what is placed on it, a section each, marked as the board marks it: a sprite's **Points**, a
tileset's **Layers** (U, made on the Settings page) and **Animations**, and
every image's **Boxes** (see "Points", "Layers", "Animated tiles", "Boxes and tags"). A row
chooses what it places and the tool with it. A font has no card. Opening another kind of image while one of these tools is
in use gives the pencil back.

The switch at the left of the top bar goes between the editors, in the order a game is
made: **Pixels** (sprites and tilesets, their origins and boxes), **World**, **Music**,
**Sounds** and, on the Mac, **Code** (see "The Code page").

The **world editor** (World, in the switch at the left of the top bar) shows every map at
its place (see "The world page"). Zoom, pan and undo work as on the board.

| Action | Keyboard / mouse |
| --- | --- |
| Palette tab: Tiles (painting), Objects | 1, 2 |
| Select; pencil (puts down what the palette's tab holds); eraser (takes away what its tab holds: on the Tiles tab, the layer chosen in its bar) | V, B, E |
| The eraser's layer, down and up its bar (All layers above the top one) | [, ] |
| Fill: what the pencil holds, over the cells joined that hold the same on its layer | G |
| Eyedropper (painting: the top tile, the one under it when taken again on the same cell; otherwise the actor, sprite or tile in front) | I |
| Flip horizontally, vertically; rotate 90° clockwise: the tiles the pencil holds (also in the bar over the maps), or the sprites selected (also in their card) | ⇧H, ⇧V, ⇧T |
| Map tool: move a map (drag it), resize the map selected from any corner | M |
| Copy, cut, paste, duplicate, select all, delete | ⌘C, ⌘X, ⌘V, ⌘D, ⌘A, Delete |
| Show every map | 0 |
| Select nothing; then back to the board | Esc |

## Development

```bash
npm test             # tests (vitest)
npm run typecheck
npm run bench        # what the engine and the editor cost at the size of a large game
npm run build        # lucarne.d.ts, then the installable static version, in dist/
npm run dts          # runtime/lucarne.d.ts again, after changing what runtime/index.ts exports
```

The meeting point is a Cloudflare Worker (`server/worker.mjs`, `wrangler.toml`), at
`https://lucarne-meet.lucarne.workers.dev`: `Meeting` (`server/meet.mjs`), its rooms in one
Durable Object. Every web build carries that address, so it never changes. Browsers learn their
address on the internet from free STUN servers (Cloudflare's and Google's) and then connect
directly. There is no TURN relay: relaying is paid per gigabyte with no limit, and a meeting
point open to anyone must never cost anything. On the Workers Free plan, past its daily limits,
requests fail until the next day, and nothing is billed. Two players whose networks do not let
them connect directly (some mobile carriers, company networks) cannot play together, and the
join says so. After a change to `server/meet.mjs` or `server/worker.mjs`: `npx wrangler deploy`
(once `npx wrangler login` was done on the Cloudflare account, on the Workers Free plan).

`lucarne dev --local-meet` serves a `Meeting` on the Mac instead, and the editor meets there
(the page says so): to try a change to the meeting point in the browser before deploying it, or
to play online with no internet. Never a game's setting.

Being open to anyone, the meeting point keeps its secrets and its limits: a host's key and each
guest's name are 128 random bits, a guest speaks with the host alone, and each address opens at
most 10 rooms and tries at most 30 codes a minute (requests up to 64 KB, 5,000 rooms, 64 joins
per room, 100 messages waiting per inbox). Its rooms live in memory: a deploy forgets them, the
games playing go on, and each host opens its room again under the same code. One Durable Object
holds every room, so waiting for messages keeps one object awake at most: within the free plan's
daily duration.

`scripts/fake-game.mjs` makes up a game at the size the engine must hold (150 maps, 15,000
actors…), to open in the editor or to measure on. The benchmarks are `bench/*.scale.ts`,
timed by `bench/measure.ts` (vitest has no `bench()` of its own); `bench/biggame.ts` loads
the fake game into the engine with its code built (`bench/gamecode.mjs`), to play it frame
by frame or profile it (`node --cpu-prof` on a bundle of a script calling it):
`runtime.scale.ts` measures the engine's parts, `game.scale.ts` the big game frame by frame,
`editor.scale.ts` the World page's gestures. The tests (`tests/`) give each part its file
(`core.test.ts` the board and its tools, `runtime.test.ts` drawing, maps and walls,
`engine.test.ts` actors, services, scripts, freezing, animations, saves and restarts,
`build.test.mjs` the build and its rules, `export.test.mjs` the web build, `types.test.mjs` lucarne.d.ts and type checks,
`example.test.mjs` the example game of `tests/example-game/` played through, `changes.test.ts`
the files other apps change, `sound.test.ts` the music…); `tests/browser.ts` fakes the browser
and a canvas for node, `tests/memory.ts` a game folder in memory.

The engine that games import (`import … from 'lucarne'`, `runtime/index.ts`, whose types are
`runtime/lucarne.d.ts`, made by `scripts/dts.mjs`) lives in `runtime/`: its one way in, which
empties it, gives it a game, starts it and runs its updates and frames (`engine.ts`: `loadGame`,
`playGame`, `updateGame`), the loop (`runner.ts`: the update rate, how it slows down when
behind, restarts), what the engine is doing and so what game code may do (`phase.ts`), the
world, its actors and the cameras (`world.ts`: `Actor.with`, `spawn`, ids and links, smooth
motion between updates, freezing, the sprites placed on the maps), the players (`players.ts`:
`joined`, `left`, each player's input, camera and music), what each player sees
(`pictures.ts`: recording `draw()` and `ui()` after each update, painting between updates) and
hears (`hearing.ts`: sounds placed from each camera), playing online (`net.ts`: `net`, the
host's and the guest's sides; `wire.ts`: pictures as text, only what changed; `playout.ts`: the
guest's steady clock; `webrtc.ts`: the
connections, through the meeting point, `server/meet.mjs`), services
(`services.ts`), the game object (`game.ts`: freezing, restart, and the settings), where
actors are, for moves, `actorsIn` and drawing (`grid.ts`), declarations and how a value is
checked (`values.ts`), walls (`collision.ts`), the maps and the camera's limits (`maps.ts`), autotiles (`autotiles.ts`), layers (`layers.ts`),
`screen.ts` (recording drawing calls, painting them), `sprites.ts`, animations (`animation.ts`), shadows (`shade.ts`), `fonts.ts`,
`input.ts`, scripts and their waits (`scripts.ts`), saves (`saves.ts`), seeded
randomness (`random.ts`), the clock and the counts of updates the engine goes by (`time.ts`), songs and
instruments (`sound.ts`: the song format, how a note plays, importing a recording; the
built-in instruments in `instruments/`, made by `scripts/instruments.mjs`), sound effects
(`sfx.ts`: the format and how a sound is made; the presets are in `editor/sounds/`; `sounds.ts`:
`sound()` and how a game plays them, `soundworker.ts` making their takes, `audio.ts` the page's
one audio context and the game's mix: the music and sounds channels, the volumes and the limiter), music (`music.ts`: `song()` and playing a player's song, `songworker.ts` making them), and the
game's settings (`game.ts`, read from `game.json`). `game.js` holds only the game's code: the editor
provides the engine when it plays it (`server/build.mjs` explains how). The server checks it
(`server/rules.mjs`), type-checks it and writes `tsconfig.json` and `lucarne.d.ts` into the game
folder (`server/gametypes.mjs`), and relays the Code page's language server (`server/lsp.mjs`).

Editor code lives in `editor/src/`:

- `main.ts`: opens the game folder and builds every page
- `bitmap.ts`, `color.ts`: pixels and operations (line, fill, flip, rotate…)
- `sprite.ts`, `png.ts`: sprite format, and tilesets (`tiles/<name>` on the board)
- `map.ts`: map format (tested in `tests/world.test.ts`)
- `font.ts`, `ttf.ts`: fonts on the board (`fonts/<name>`), the presets (`editor/fonts/`), and importing a pixel font, its numbers read from the file (tested in `tests/font.test.ts`)
- `storage.ts`, `project.ts`: reading and writing the game folder (local server or OPFS),
  each save replacing only the version of a file the editor read (`server/version.mjs`)
- `autosave.ts`: saving, the same on every page, and reading again what changed on disk
- `board.ts`: sprite positions (`board.json`), and where new ones go
- `layout.ts`: named rectangles that never overlap, the sprites on the board as the maps in the world: what is on top, where a dropped one settles, resizing by a corner
- `model.ts`: what each page's state is to its views (the board, the world, a song, a sound): something to listen to
- `server/names.mjs`: the one rule for names (of sprites, maps, songs, sounds, actors…), shared with the server
- `server/layout.mjs`: the game folder, every file at its fixed name and place, shared with the server
- `editor.ts`: the board, tools, selection, history — no DOM, tested in `tests/`
- `copies.ts`: finding the copies of the selected pixels, linked so that drawing in one draws in all (tested in `tests/copies.test.ts`)
- `history.ts`: undo and redo, the same on every page, each keeping its newest 64 MB of changes
- `viewport.ts`, `view.ts`, `input.ts`: zoom and panning, rendering the board, mouse, pen and gestures
- `world.ts`: the world editor's maps, tools, history — no DOM, tested in `tests/world.test.ts`
- `worldview.ts`, `worldpage.ts`: rendering the world, and its page
- `actors.ts`: the values a map sets on a placed actor — no DOM, tested in `tests/actors.test.ts`
- `actortypes.ts`: the game's actors as their headers declare them, drawn by their own code (each placed one with its own values)
- `inspector.ts`: what the header of the actors selected on the world page declares, one row per kind, to set
- `music.ts`: the Music page's song, instruments, tools and history — no DOM, tested in `tests/music.test.ts`
- `accompany.ts`: Accompany, the key and chords found under a song and the notes played on them — no DOM, tested in `tests/accompany.test.ts`
- `musicpage.ts`, `songgrid.ts`, `musicplayer.ts`, `instruments.ts`: the Music page (its lists, transport, keys), its grid (drawing the song, what the pointer does on it), playing a song in a loop, the instruments and their import
- `sing.ts`: a voice made notes (pitch tracking, notes) — no DOM, tested in `tests/sing.test.ts` and scored on recorded takes in `tests/sing-takes.test.mjs`; `singdialog.ts` the popup it is sung in, `microphone.ts` hears it
- `sfx.ts`: the Sounds page's sound, strokes, settings, sound code and history — no DOM, tested in `tests/sfx.test.ts`; `sfxpage.ts` the page
- `app.ts`: the Pixels page (the board, its tools and shortcuts, saving it); its panels: `palettepanel.ts`, `spritelist.ts` (the sprites, tilesets and fonts, and what is done from the list), `frames.ts` (the animation), and `thumbs.ts`, the small pictures their lists show
- `palettes.ts`, `lospec.ts`: palettes from Lospec, bundled to pick offline, and importing another one
- `session.ts`: what the pages share: playing, syncing with GitHub, and saving every page first
- `menu.ts`, `settings.ts`: the burger menu, pages, and the settings page (`game.json`, GitHub)
- `buildpage.ts`: the Build page (Mac only), which asks the server for the web build (`server/export.mjs`: the player bundled by Vite, the game's files and the zip) and to show it in the Finder
- `gamedata.ts`: the game's data and code as the engine plays them, read through a `Project`: shared by Play, the World page and the web build
- `player.ts`, `editor/player.html`: the web build's page, reading the game from the build's `game/` folder
- `play.ts`: play mode (loads `game.js`, runs it, pause and stop, the seed, the Saves menu, `?play` and `window.lucarne`); `handle.ts` what `window.lucarne` says of actors and services; `saves.ts` the saves' IndexedDB store
- `codepage.ts`, `code.ts`: the Code page (CodeMirror, the language server, the files and their errors), and its logic without DOM: new files, class names, source maps (tested in `tests/code.test.mjs`); `codelinks.ts` opens a file there from anywhere
- `dialog.ts`, `icons.ts`, `style.css`: dialogs and toasts, the icons, the look of every page
- `iosedge.ts`: keeps iPadOS from blurring the top of the installed app
- `github.ts`: GitHub sync (three-way comparison; the REST API to read, GraphQL for text files and the commit), tested in `tests/sync.test.ts` against a fake GitHub that counts requests

The local server (`server/fs-plugin.mjs`) only accepts paths inside the game folder,
excluding hidden files (`.git`…), and rejects requests coming from another site. It refuses
a write over a version of a file the editor has not seen, and tells the editor of every
change in the folder, over Vite's websocket.

MIT license. Icons come from [Material Symbols](https://fonts.google.com/icons) (Google, Apache 2.0 license).
