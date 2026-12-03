# Lucarne runtime redesign: implementation brief

Dec 3, 2026 · @Zacharie

## 1. How to use this brief

This brief specifies a rewrite of Lucarne's game-facing runtime: how actors, global state, time, pause, animation, saves and randomness work. Every decision in it was made with the project's owner; implement it as written, without asking questions. Where a detail is not specified, follow the repository's `CLAUDE.md` conventions and the principles in section 2, and note the choice in a code comment.

**Audience.** An AI working in the `lucarne` repository (github.com/ZacharieMenetrier/lucarne), with the repo cloned and Node available.

**Scope.** The runtime (`runtime/`), the build (`server/build.mjs`, `bin/lucarne.mjs`), the editor parts that read actors or run the game (`editor/src/actortypes.ts`, `play.ts`, `inspector.ts`, `worldpage.ts`, `world.ts`, `map.ts`), the tests, the README and `CLAUDE.md`.

**No migration.** No game has been made with Lucarne yet. Delete old APIs outright: no compatibility layer, no deprecation, no dual paths. `scripts/fake-game.mjs` and test fixtures are rewritten to the new API.

**Ground rules that still apply (from `CLAUDE.md`).**

- Convention over configuration: one right behavior, no options. Files and folders have fixed names; the engine finds them.
- The engine gives building blocks; the game writes itself. The engine never ships a dialogue box, menu, HUD or preset.
- The code declares, the editor sets. Anything the editor sets is data in a file, never written into code.
- Reuse goes through inheritance and plain functions in `code/`. There are no components.
- AI first: everything must be runnable, playable and checkable by an AI through `window.lucarne` and vitest.
- Comments explain why, in the repository's existing plain style. Keep the README the single reference for the API, file formats and code layout, and rewrite it to match.

**Names.** Use the names in this brief exactly (`use`, `services/`, `start`, `until`, `signal`, `link`, `byId`, `restart`, `animation`, `saves`, `random`). The owner may rename some later; keep each name defined in one place so a rename is mechanical.

## 2. The model in one page

The engine owns three things that it currently guesses: **declarations** (what the editor can set), **lifetimes** (when things exist and what they own) and **time** (when code runs). Everything below follows from that.

| Concept | What it is | Where it lives |
| --- | --- | --- |
| Actor | A thing in the world, with a position that means something. Placed on maps or spawned. | `actors/<name>.ts`, default export extends `Actor` |
| Declaration | What the editor can set on an actor, written in the class header `Actor.with({...})`. Plain fields are private state. | The class header |
| Service | A singleton: global state and behavior. Exactly one instance per Play, reached with `use(X)`. Not in the world. | `services/<name>.ts`, default export extends `Service` |
| The game service | The service named `game`: draws the ground under the maps and the one UI render. | `services/game.ts` |
| Script | A generator function (`function*`) started with `start()`, owned by an actor or a service. The only way code runs over time. | Methods of actors and services, helpers in `code/` |
| Waitable | What a script yields: `wait(n)`, `press(button)`, `until(fn)`, a `signal`, a script handle, an animation's `play()` or `shows()`. | `lucarne` |
| World time | `time.ms`: advances only while the world runs; stops during a pause. | `time` |
| Real time | `time.uiMs`: always advances, pauses included. | `time` |

**The rules in short.**

1. Actors have `create()`, `draw()` and the scripts they start. There is no `update()`. Continuous behavior is a script with a loop: `for (;;) { …; yield wait() }`.
2. Every waiting script resumes at the start of an update, in the order it started waiting. A started script runs immediately until its first `yield`.
3. Removing an actor stops every script it owns; their `finally` blocks run.
4. Pause stops world time. Actors live in world time and freeze. Services live in real time and keep running. Only a service can pause; a pause lasts until the script that called `game.pause()` ends.
5. Nothing is hidden: no method runs because of its name (except the fixed lifecycle `create()`, `draw()`, `ui()`), no actor draws unless its `draw()` draws, no field becomes editable unless declared.
6. Misuse fails loudly, at build time when possible, otherwise at the line that did it, with an error naming the actor or service, the script and what to do instead (section 15).
7. Game code has no `async`, no `await`, no `Math.random`, no DOM. One notion of "later" exists: a script.

## 3. Repository map: what changes where

Read `CLAUDE.md`, the README and these files before starting. Files not listed (sprites, maps' tiles, fonts, sound, music, shading, collision, grid, input, the pixel and music editors, GitHub sync) keep their behavior; only their call sites change.

| File | Today | Change |
| --- | --- | --- |
| `runtime/values.ts` | Variables found by sniffing default values (`kindOf`, `variablesOf`, `NOT_VARIABLES`); `place()` returns a frozen marker turned into `null` by `nowhereToNull` | Rewrite: declaration helpers (`number`, `text`, `switch`, `lines`, `place`, `oneOf`, `link`, `sprite` kind) returning typed declaration objects; schema read from the class; `checkValues` validates against the schema |
| `runtime/world.ts` | `Actor` with `update()`; x/y/box accessors added with `Object.defineProperties` plus `declare`; `construct` deletes and reassigns shadowing fields; `probe`; removal at end of update; `updateWorld` loops actors | Rewrite: `Actor.with`, real get/set accessors, values assigned in the `Actor` constructor, immediate `spawn`/`remove`, `touching`, `map`, `id`, link getters, `byId`; no `update()`; `updateWorld` becomes the update sequence of section 11 |
| `runtime/scripts.ts` | Promise-based `wait`/`press`; `setRunning(class)`; `wakeScripts` with a 1024-step microtask settle loop (`SETTLE_STEPS`) | Rewrite: generator scheduler, owners are instances, handles, `until`, `signal`, pause holding, synchronous |
| `runtime/runner.ts` | Async update queue, `unhandledrejection` hook (`onRejection`, `isGameError`), `nextTask` between updates | Simplify: updates are synchronous; errors are thrown and caught directly |
| `runtime/game.ts` | `game({ start, draw, ui })` config; `game.paused` boolean; `game.darkness` | Remove `game()`, `GameConfig` and `game.paused`. Keep settings code. `game` becomes the engine object with `pause()`, `restart()`, `darkness` |
| `runtime/time.ts` | `time.ms` (world), `time.uiMs` (UI), `currentUpdate` | Keep; world clock stops while any pause is held |
| `runtime/sprites.ts` | `Sprite` with `frameAt(ms)` | Keep; add `animation()` (new file `runtime/animation.ts`) |
| `runtime/screen.ts` | `screen.sprite` animates on the world clock in `draw`, the UI clock in `ui` | Accept an `Animation` as well as a `Sprite` |
| `runtime/engine.ts` | `loadGame` | Load services, saves; start sequence of section 11; `restart()` |
| `runtime/index.ts` | Exports for games, plus `registerActors` | Export the new API only; internals move to an internal module used by `game.js` and the editor |
| new `runtime/services.ts` |  | `Service`, `use`, creation order |
| new `runtime/saves.ts` |  | `saves` |
| new `runtime/random.ts` |  | `random` |
| `server/build.mjs` | Rolldown builds `actors/` and `code/` into `game.js`; virtual `lucarne` module maps to `globalThis.__lucarne` | Also builds `services/`; registers services; runs the build-time checks of section 5; runs `tsc` |
| `bin/lucarne.mjs` | `lucarne dev` | Writes `tsconfig.json` and `lucarne.d.ts` into the game folder |
| `server/layout.mjs` | Folder names | Add `services/`; drop `code/main.ts` as a special file |
| `editor/src/actortypes.ts` | Probes instances to find variables and draw pictures | Read the schema from the class; probe only to draw |
| `editor/src/inspector.ts`, `worldpage.ts`, `world.ts`, `map.ts`, `actors.ts` | Variable rows; Pick for places | Dropdown for `oneOf`, Pick for `link`, sprite picker for `sprite`; actor IDs |
| `editor/src/play.ts` | Plays `game.js`, AI handle | New handle functions (section 16) |
| `README.md`, `CLAUDE.md` | Document the old API | Rewrite the affected sections |
| `tests/*` | Cover the old API | Rewrite; add the tests of section 18 |

The Code page (16.3) adds `editor/src/codepage.ts` (the page) and `server/lsp.mjs` (the language server bridge), and changes `editor/src/menu.ts` (the page, last), `server/build.mjs` (a source map kept in memory) and `server/fs-plugin.mjs` (the `GET /__lucarne/build/map` route). New dependencies: `codemirror`, `@codemirror/lang-javascript`, `@codemirror/lsp-client`.

## 4. Game folder layout

The layout gains `services/` and two engine-written files; `code/main.ts` stops being special. Everything else in README "Game files" is unchanged.

```
my-game/
  game.json            settings, unchanged
  palette.json  board.json  sprites/  tiles/  maps/  fonts/  instruments/  songs/  sounds/   unchanged
  actors/<name>.ts     an actor: default export extends Actor; the name is the file's
  services/<name>.ts   a service: default export extends Service; the name is the file's
  services/game.ts     the game service (optional): draw() is the ground, ui() the one UI render
  code/**/*.ts         plain helpers (functions, scripts, constants); nothing here is special
  tsconfig.json        written by `lucarne dev`, never edited
  lucarne.d.ts         written by `lucarne dev`, never edited: the game-facing API's types
  game.js              built from actors/, services/ and code/; committed, never edited
```

- **Names.** A service's name is its file name, with the same rules as actors (lowercase, `-` and `_`). `use()` takes the class, never the name. In actors/ and services/, the class is named after its file in PascalCase (hero.ts gives Hero, big-slime.ts gives BigSlime), and file names start with a letter; the build enforces both (5.3). The name appears in errors, in `lucarne.services()` and in the creation order.
- **`services/game.ts`** is optional. When it is missing, the ground is the maps alone and there is no UI.
- **`code/`** holds helpers imported by actors and services. A class in `code/` that extends `Actor` is an actor that is never placed (it can be spawned), as today. A class in `code/` that extends `Service` is a build error: "services live in services/\<name>.ts".
- **Module top level.** Top-level code in any game module may define constants, load sprites, sounds and fonts (`sprite('x')`, `sound('x')`), and declare functions. It must not change the world: `spawn`, `remove`, `start`, `game.pause` and `saves.write` at top level throw ("… at the top of a file: do it in a service's create()").
- **`tsconfig.json` and `lucarne.d.ts`** are rewritten by `lucarne dev` each time it starts, so they always match the engine. They are committed, so an AI or an editor in a fresh clone type-checks without running anything. Their content is in section 5.
- **GitHub sync** (`editor/src/github.ts`) keeps syncing `game.js` for the iPad as today; it does not sync `actors/`, `services/`, `code/`, `tsconfig.json` or `lucarne.d.ts`.

## 5. Build and type checking

Code is written on the Mac (or by an AI in the folder). `lucarne dev` builds `game.js` with rolldown as today, then runs three layers of checks: the build-time rules below (they block), then `tsc` (it blocks Play too).

### 5.1 `tsconfig.json` written into the game folder

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023"],
    "types": [],
    "strict": true,
    "noEmit": true,
    "isolatedModules": true,
    "useDefineForClassFields": true,
    "skipLibCheck": false,
    "paths": { "lucarne": ["./lucarne.d.ts"] }
  },
  "include": ["actors", "services", "code", "lucarne.d.ts"]
}
```

- `lib: ["ES2023"]` with no DOM: `setTimeout`, `fetch`, `document`, `window` do not exist for game code.
- `useDefineForClassFields` makes TypeScript reject a field that shadows an engine accessor (error TS2610, section 6.5).

### 5.2 `lucarne.d.ts`

One bundled declaration file of the game-facing API exported by `runtime/index.ts`, and nothing else: no `registerActors`, no `probe`, no internal state. Generate it when the engine package is built (a d.ts bundler such as `rolldown-plugin-dts` over `runtime/index.ts`), ship it in the package, and have `lucarne dev` copy it into the game folder. Public signatures must not mention DOM types (`CanvasImageSource`, `HTMLCanvasElement`…): a test type-checks the example game of section 19 with the tsconfig above.

### 5.3 Build-time rules (block the build)

A rolldown plugin parses every module of `actors/`, `services/` and `code/` (rolldown's own parser, `this.parse`) and refuses the build with `file:line:col` and the message. Each is a hard error, shown where build errors show today (editor and terminal).

| Rule | Detects | Message (gist) |
| --- | --- | --- |
| No async | `async` functions, methods, arrows; `await`; `for await` | "Game code has no async: use a script (function\*) and yield wait(), press(), until() or a signal." |
| No foreign time or randomness | Free references (not declared in the file) to `Math.random`, `Date`, `performance`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `queueMicrotask`, `Promise`, `fetch`, `XMLHttpRequest`, `WebSocket`, `window`, `document`, `globalThis`, `localStorage`, `sessionStorage`, `indexedDB` | "Math.random breaks replays: use random() from lucarne." / "\<name> is not available to games: the engine owns time, storage and the screen." |
| No endless loop without yield | A loop whose condition is constant true (`for (;;)`, `while (true)`, `do … while (true)`) and whose body, nested functions excluded, contains no `yield`, `break` leaving it, `return` or `throw` | "This loop never yields and would freeze the game: add yield wait() inside it." |
| Services live in services/ | A class extending `Service` outside `services/`; a `services/` file whose default export does not extend `Service` | "A service is services/\<name>.ts, its default export extending Service." |
| Actors live in actors/ | An `actors/` file whose default export does not extend `Actor` (today's check, kept) | unchanged |
| Classes are named after their files | In actors/ and services/: a default-exported class whose name is not the file name in PascalCase (hero.ts → Hero, big-slime.ts → BigSlime); an unnamed default class; a file name not starting with a letter; two files giving the same class name (big-slime.ts and big\_slime.ts). Files in code/ are free. | "actors/hero.ts exports class Villager: name it Hero (the class is named after its file)." Reported at the class name's line and column. |

### 5.4 Type errors (block Play)

After each successful build, run `tsc -p <game folder>` (TypeScript 7, the engine's dependency). **Any type error blocks Play**, exactly like a build error: ▶ and ⌘↵ show the errors instead of starting the game, `?play` shows them instead of the game, and `lucarne.play()` and `lucarne.step()` reject with them. Errors are listed as `file:line:col message` in the editor and in the terminal, and returned by `lucarne.typeErrors()` (section 16).

Why: errors are cheaper the earlier they are found, for a person and for an AI. A game that does not type-check never runs. The iPad plays the committed `game.js` and runs no checks; since a game with type errors never plays on the Mac, it is never committed in that state by the normal flow.

## 6. Actors

An actor is a thing in the world. Its class header declares what the editor can set; its plain fields are its own state; it has `create()`, `draw()` and the scripts it starts, and nothing else runs on its own.

### 6.1 Example

```ts
// actors/guard.ts
import { Actor, animation, number, oneOf, place, screen, sprite, wait, type Script } from 'lucarne'

export default class Guard extends Actor.with({
  box: sprite('guard').box,        // the engine's: walls stop it (not editable)
  face: sprite('guard'),           // a sprite declaration: picked per placed guard
  speed: number(0.5),
  mode: oneOf('idle', 'patrol'),   // typed 'idle' | 'patrol', a dropdown in the editor
  post: place(),                   // typed Place | null
}) {
  body = animation(this.face)      // a plain field: sees the declared values already
  #facing = 1                      // private state, never shown

  create() {
    if (this.mode === 'patrol') this.start(this.patrol())
  }

  *patrol(): Script {
    for (;;) {
      // walk toward this.post, then back…
      yield wait()
    }
  }

  draw() {
    screen.sprite(this.body, 0, 0, { flipX: this.#facing < 0 })
  }
}
```

### 6.2 Declarations: `Actor.with(header)`

`Actor.with(header)` is a static method available on every actor class. It returns a subclass of `this` whose instances are typed with the declared values. `class Boss extends Guard.with({ phase: number(1) })` inherits `face`, `speed`, `mode`, `post` and adds `phase`.

- Every key of the header is one of: `box` (the engine's box, a `Box`, not editable), a declaration made with the helpers below, or a `Sprite` (from `sprite('name')`), which is a sprite declaration. Anything else throws when the class is defined: "`<key>` in the header of \<actor> is not a declaration: use number(), text(), flag(), lines(), place(), oneOf(), link() or sprite()".
- A subclass may redeclare a parent's key with the same kind to change its default. Another kind throws when the class is defined.
- The editor lists declarations in header order, the parent's first.
- The engine reads the schema from the class (a static, internal property set by `with`), never from an instance.
- The TypeScript shape is fixed and verified: `static with<C extends abstract new (...a: any) => Actor, const S extends Record<string, Decl<unknown> | Sprite | Box>>(this: C, header: S): C & (abstract new (...a: any) => InstanceType<C> & ValuesOf<S>)`, where `ValuesOf` maps each declaration to its value type. The constructor stays public in the types (TypeScript cannot keep a protected constructor through `with`); `new` throws at run time as today.

| Helper | Type in code | Editor | In the map file | Notes |
| --- | --- | --- | --- | --- |
| `number(d)` | `number` | number field | number |  |
| `text(d)` | `string` | text field | string |  |
| `flag(d)` | `boolean` | switch | boolean | `switch` is a reserved word, hence `flag` |
| `lines(...d)` | `string[]` | lines editor | array of strings | may be empty |
| `place()` | `Place \| null` | arrow and Pick, as today | `{ map, x, y }` | default `null`; no marker object any more |
| `oneOf('a', 'b', …)` | `'a' \| 'b' \| …` | dropdown | string | default = the first; a map value outside the set is an error |
| `link(Type)` | `Type \| null` | Pick on the maps (section 7) | target's id string | a getter resolved on each read |
| `sprite('name')` | `Sprite` | sprite picker (the game's sprites) | sprite name | default = that sprite |

A value is the declared default, then the map's value, then `spawn`'s value; the last set wins. `checkValues` validates map values against the schema; an unknown key or a wrong kind stops the game with an error naming the map and the variable (as today), and the editor shows it in red.

### 6.3 Construction order

`spawn(Type, values?)`, and the placement of map actors, construct an actor in this order:

1. The engine sets an internal construction context: the type, the merged values, the id (placed actors) and the position.
2. `new Type()` runs the `Actor` constructor first. It throws when there is no construction context ("never new: spawn(Type, values) or place it on a map"). It assigns `x`, `y`, `box` (the header's, or none), `id`, and every declared value as an own property (links as getters).
3. The subclass field initializers run. They see the final declared values: `body = animation(this.face)` gets the face set on the map.
4. The actor joins the world: listed in the grid and in queries.
5. `create()` runs. Scripts it starts run until their first `yield` (section 9).
6. `spawn` returns the actor.

**At game start**, every placed actor runs steps 1 to 4 first, map by map (maps by name, actors in file order), and only then does each run `create()` in the same order. So every link resolves inside `create()`.

`spawn`'s values are typed as `Partial<ValuesOf<header>> & { x?: number; y?: number }`: only declared keys and the position. Plain fields cannot be set from outside.

### 6.4 Plain fields

A field that is not in the header is the actor's own state: never shown, never set by maps or `spawn`, never saved by the engine. It may hold anything: objects, lists, other actors, animations.

### 6.5 Engine fields

- `x`, `y`, `box` are real `get`/`set` accessors in the `Actor` class body. Delete the `Object.defineProperties` plus `declare` setup and the delete-and-reassign workaround in `construct`. TypeScript then rejects a subclass field named `x`, `y` or `box` (TS2610, verified). The grid still sees every change; a `NaN` position or box still stops the game naming the actor.
- `id: string | null` (read-only): the placed actor's permanent id, `null` for spawned actors (section 7).
- `map: string | null` (getter): the name of the map under the actor's feet now, via `mapAt(x, y)`; `null` outside every map.
- `removed: boolean` (getter), as today.

### 6.6 Lifecycle

- **No `update()`.** `Actor` declares `update?: never` so TypeScript rejects one, and registering a class that has an `update` method throws: "Actors have no update(): start a script in create() (a loop with yield wait() runs every update)."
- **`create()`**: once, at step 5. Optional.
- **`draw()`**: optional. An actor without `draw()` draws nothing; there is no default drawing. Unchanged otherwise: around itself, sorted by `y`, smooth between updates, only near the screen. It must change nothing (section 15).
- **`remove()`** is immediate: the actor leaves the grid and every query at once, its scripts are stopped (their `finally` blocks run before `remove()` returns), it is no longer drawn, and `camera.follow` lets go of it. Called by an actor's own running script, it also ends that script as `return` would: nothing after `this.remove()` runs. Calling `remove()` again does nothing.
- **After removal**, calling `move`, `place`, `start` or `touching` on it throws: "\<actor> was removed: keep its id, or check .removed". Reading its fields still works.

### 6.7 API

| Member | Does |
| --- | --- |
| `static with(header)` | Declarations (6.2) |
| `create()`, `draw()` | Lifecycle (6.6) |
| `start(script): ScriptHandle` | Starts a script owned by this actor (section 9) |
| `remove()` | 6.6 |
| `move(dx, dy)`, `place(x, y)` | Unchanged |
| `touching(Type?): T[]` | Actors whose boxes overlap this one's box (feet when without a box), in creation order, excluding itself; a thin wrapper over `actorsIn` |
| `x`, `y`, `box`, `id`, `map`, `removed` | 6.5 |

Module functions: `spawn(Type, values?)`, `find(Type)` and `actorsIn(area, Type?)` unchanged except that removed actors are never returned; `byId(id): Actor | null` (section 7).

### 6.8 The editor's pictures

The editor draws actors without running the game:

- **Objects tab**: one instance per actor class, built with steps 1 to 3 and the declared defaults, never in the world, no `create()`.
- **Placed actors on the maps**: one instance per placed actor, steps 1 to 3 with that actor's map values, so a per-actor `sprite` declaration shows.
- In these instances, links read `null`, world time is 0 (animations show frame 0), and `use(X)` returns a fresh instance of the service built without `create()` (one per editor refresh), so field initializers that call `use()` work.
- When `draw()` throws there, the editor shows the actor as a red frame with the message: "draw() ran with this actor's values and no create(): \<error>. What draw() needs must be declared or set where its field is declared."

## 7. Placed-actor IDs and links

Every placed actor gets a permanent id, written by the editor into its map file. Links between placed actors and saves both rely on it.

### 7.1 IDs

- **Format**: 8 characters of lowercase base 36, random, unique across the whole game (all maps). In the map file: `{ "actor": "villager", "id": "k3f9a2x1", "x": 40, "y": 96 }`.
- **Assigned by the editor** when an actor is placed, pasted from a copy, or duplicated (⌘D). A copy gets a new id.
- **Kept** when an actor is dragged, nudged, moved into another map, cut and pasted (a move), or when its map is moved, renamed or resized.
- **Missing ids**: when the editor loads a map whose placed actors lack ids, it assigns them and saves the map (there are no existing games, but test fixtures and hand-written maps may lack them).
- **At run time**, a placed actor without an id stops the game: "maps/town.json: the villager at (40, 96) has no id. Open the game in the editor once." Two placed actors with the same id stop the game naming both.
- `actor.id` is the id for placed actors, `null` for spawned ones. Ids are the same after `game.restart()`.
- `byId(id: string): Actor | null` returns the live placed actor with that id, or `null` (removed, or no such id). Typed overload: `byId(id, Type)` returns `T | null` and throws when the actor is not a `Type`.

### 7.2 Links

```ts
// actors/lever.ts
export default class Lever extends Actor.with({ door: link(Door) }) {
  pull() { this.door?.open() }          // this.door: Door | null
}
```

- `link(Type)` declares a link to one placed actor of that class (or a subclass). The map stores the target's id: `"door": "p0q7m2c9"`.
- **Resolved on every read.** The property is a getter that calls `byId`. It returns `null` when unset, when the target was removed, or in the editor's pictures. A link never holds a removed actor.
- **Validation at load**: a link to an id that no placed actor has stops the game naming the map, the actor and the link; a link to an actor of the wrong class too.
- **Editor**: the row shows the target (`door · house`) with ↗ to show it, **Pick** to set it by clicking an actor on the maps (only actors of that class are pickable; Esc cancels), and ↺ to clear it. A selected actor shows an arrow to each of its link targets, like places. A link whose target was deleted shows in red. Deleting an actor that others link to is allowed; their links turn red.
- Links are only between placed actors. Code keeps ordinary references to spawned actors; those fail loudly after removal (6.6).

## 8. Services

A service is a singleton the engine owns: one instance per Play, reached by class with `use(X)`, typed, never null. Services replace `code/main.ts`'s `game({ start, draw, ui })`, module-level game state and invisible "director" actors.

### 8.1 Example

```ts
// services/inventory.ts
import { Service, signal } from 'lucarne'

export default class Inventory extends Service {
  coins = 0
  items: string[] = []
  changed = signal()
  add(n: number) { this.coins += n; this.changed.emit() }
}

// actors/chest.ts
import Inventory from '../services/inventory'
export default class Chest extends Actor.with({ item: text('key') }) {
  inventory = use(Inventory)              // typed, never null, the same instance everywhere
  open() { this.inventory.items.push(this.item) }
}
```

### 8.2 Rules

- **Where**: `services/<name>.ts`, default export extending `Service`. The build registers every file of `services/` (section 5.3).
- **`use(Type)`** returns the one instance of that service class. It throws for a class that is not a registered service, and at the top level of a module ("use() at the top of a file: call it in a field or a method").
- **Construction**: when a Play starts (and on `game.restart()`), the engine constructs every service in file-name order. A `use(Other)` met while constructing (in a field initializer) constructs `Other` first if needed. A cycle throws: "services/a.ts and services/b.ts use each other while being constructed: call use() inside a method".
- **`create()`**: after all services are constructed, each service's `create()` runs, in file-name order, before any placed actor exists (section 11). A service that needs actors waits for them in a script.
- **Fresh every time**: each Play and each `game.restart()` builds new instances. Nothing survives except saves.
- **No position, not in the world**: services are never returned by `find`, `actorsIn` or `touching`. They have no `remove()`.
- **No `update()`**: same check as actors. Continuous behavior is a script.
- **Scripts**: `this.start(script)` starts a script owned by the service. Services live in real time (section 10).
- **Only the game service draws**: a service other than `services/game.ts` that defines `draw()` or `ui()` throws at registration: "only services/game.ts draws: add this to its ui()".

### 8.3 `services/game.ts`

```ts
// services/game.ts
import { Service, screen, use } from 'lucarne'
import Hud from './hud'
import Dialogue from './dialogue'

export default class Game extends Service {
  draw() { screen.clear('#1a1c2c') }              // the ground: through the camera, under the maps
  ui() { use(Hud).render(); use(Dialogue).render() }  // the one UI render, back to front
}
```

- `draw()` replaces `game({ draw })`: drawn through the camera, under the maps, part of the ground where shadows fall, darkened by `game.darkness`. World time.
- `ui()` replaces `game({ ui })`: on the screen itself, over everything, not darkened, real time. The one place the UI is drawn; its order is the order of the calls.
- Both only draw (section 15).
- Other services expose their drawing as ordinary methods that `ui()` calls (`render()` above). The registration check of 8.2 rejects a service other than `game` that has a method named exactly `draw` or `ui`, so those two names always mean the lifecycle methods.

### 8.4 Deferred

`Service.with({...})` (game-wide values declared like actors' and set in Settings) is not part of this work.

## 9. Scripts

A script is a generator (`function*`) started with `start()` and owned by the actor or service whose `start()` was called. It is the only way game code runs over time. The scheduler is synchronous: no promises, no microtasks, no settle loop.

### 9.1 Types

```ts
type Script<R = void> = Generator<Waitable | Script<unknown>, R, unknown>

interface ScriptHandle {          // returned by start(); itself a Waitable
  readonly done: boolean
  stop(): void
}
```

`Waitable` is an opaque engine type: the values returned by `wait`, `press`, `until`, a `Signal`, a `ScriptHandle`, and an animation's `play()` and `shows()`. With a `Script` return type, `yield 5` is a type error (verified).

### 9.2 Starting

- `owner.start(gen)` takes a generator object: `this.start(this.patrol())`. Passing a function throws: "start() takes a running script: this.start(this.patrol()), with the ()". Passing a generator already started throws.
- **Runs immediately** until its first `yield` (or its end), inside the `start()` call, then `start()` returns the handle. Code after `start()` sees what the script set up.
- **Owner** = the object whose `start()` was called, whoever calls it. `hero.start(walkTo(hero, 120, 80))` from a door's script is owned by the hero.
- `start` exists only on actors and services. Scripts cannot be started at module top level, in `draw()`, in `ui()` or in an `until` condition (section 15).

### 9.3 What a script yields

| Yield | Resumes at the start of the update… |
| --- | --- |
| `wait(n = 1)` | …n updates later. `n` is a whole number ≥ 1, else it throws. An actor's script counts only updates in which the world ran (not paused); a service's counts every update. |
| `press(button)` | …in which that button is newly pressed, a press that came after the wait started (the press that started a conversation never skips its first line, as today). The press is taken (9.6). |
| `until(fn)` | …at which `fn()` returns true when checked. `fn` is checked at the start of each later update at the script's turn, never on the update it was yielded in, even if already true. `fn` must only read: changing the world in it throws. |
| a `Signal` | …after the next `emit()` that follows the yield. Several emits before that update wake it once. |
| a `ScriptHandle` | …after that script has ended (returned, stopped, or its owner removed). Already ended: the next update. |
| `anim.play(s)`, `anim.shows(n)` | …see section 12. |
| `yield* sub()` | Runs `sub` inside the same script (plain JavaScript); its return value is the result. |
| `yield sub()` (a generator object) | Treated exactly as `yield* sub()`: the engine runs it as part of the same script and gives back its return value. |
| anything else | Throws: "a script yields wait(), press(), until(), a signal, a script handle, an animation's play() or shows(), or another script — got \<value>". |

`wait()` and `press()` may be called only while a script is being run by the engine (started or resumed); called anywhere else they throw: "wait() only works in a script: yield wait(30) inside a function\* started with start()". `until()` and signals follow the same rule for yielding (creating a `Signal` with `signal()` is allowed anywhere except draw and UI).

### 9.4 Signals

```ts
changed = signal()          // a field of a service or an actor
this.changed.emit()         // in a script, create() or a method called from one
yield use(Inventory).changed
```

- `signal()` returns a `Signal`. `emit()` takes no value: events say that something happened, the state says what.
- `emit()` wakes the scripts waiting on it at the start of the next update, never during the current one. Calling it in `draw()`, `ui()`, an `until` condition or at module top level throws.

### 9.5 Ownership, stopping and errors

- **Owner removed** (6.6) or **`handle.stop()`**: the engine calls `.return()` on the script's generators, innermost first, so `finally` blocks run, synchronously, before `remove()` or `stop()` returns. A `yield` inside a `finally` during a stop throws: "a finally block cannot wait". The handle becomes `done`.
- **A script stopping itself** (its owner removes itself from inside it): the engine unwinds it immediately, like `return`, with `finally` blocks run (implementation: an internal stop token thrown and caught by the scheduler, never visible to game code).
- **`game.restart()` and stopping the Play** discard every script without running `finally` blocks: the whole world is thrown away.
- **An error thrown by a script** stops the game. The message names the owner (`villager k3f9a2x1`, or `service dialogue`) and keeps the error's stack, which names the generator function and the line. There is no "skip and continue".

### 9.6 The wake rule and buttons

- **One rule**: every waiting script resumes at the start of an update. The wake phase (section 11) takes the list of waiting scripts as it is when the phase starts, in the order they started their current wait, and resumes each one whose wait is satisfied, one at a time, until its next `yield` or its end. A script that yields again during the phase waits at least until the next update.
- **Presses first**: within the wake phase, `press()` waiters are resumed first (in wait order), then all other waiters (in wait order). A press taken by a `press()` waiter is gone for the rest of the update: `input.pressed(button)` reads `false`, `input.down(button)` stays `true`, and no other `press()` waiter gets it. This keeps one press doing one thing.
- **During a pause**, actors' scripts are skipped: they keep their place in the order, and their `wait(n)` does not count paused updates (section 10).
- **No same-update reactions**: a signal emitted or a condition made true during an update wakes its waiters at the start of the next one. A chain A → B → C takes three updates. Mechanics that must happen together are direct calls (`enemy.hurt(3)` calls `this.die()`); signals are for reactions that may happen one update later. (Settling chains within the same update was considered and rejected for this work; keep the wake point in one function so it could be added later without changing game code.)

## 10. Time and pause

Pause stops world time. Actors live in world time, so they freeze. Services live in real time, so they keep running, and they can read world time.

### 10.1 Clocks (`runtime/time.ts`, names unchanged)

| Clock | Advances | Used by |
| --- | --- | --- |
| `time.ticks`, `time.ms` (world) | Only in updates where no pause is held | Actors' `wait(n)`, `game.draw()`, sprites and animations drawn in `draw()`, the camera |
| `time.uiMs` (real) | Every update, pauses included | Services' `wait(n)`, sprites drawn in `ui()` |

### 10.2 Pause

```ts
// services/dialogue.ts
*show(text: string): Script {
  game.pause()            // held by this script
  this.text = text
  try { yield press('action') } finally { this.text = '' }
}                         // released here, however the script ends
```

- `game.pause()` may be called only by a script owned by a service, while the engine runs it. Called by an actor's script it throws: "only a service can pause: actors are the world, and the world stops". Called outside a script (in `create()`, a plain method not run by a script, top level) it throws: "game.pause() works in a service's script: the pause lasts until that script ends".
- **The pause is held by the script that called it** and released when that script ends, however it ends (returns, throws, is stopped). Calling `game.pause()` again in the same script changes nothing. `game.resume()` releases the calling script's hold early; with no hold it does nothing.
- `game.paused` is a read-only getter: true while at least one hold exists. Setting it throws (it was a writable boolean before; there are no games to migrate).
- Two holders (a dialogue, then a pause menu over it): the world stays paused until both have ended.

**While paused:**

- Actors' scripts are not resumed and their waits do not count; actors' `until` conditions are not checked.
- World time stops; the camera does not follow; animations on world time hold their frame.
- Everything is still drawn: `game.draw()`, maps, actors' `draw()` (with frozen time), then `ui()`.
- Services' scripts run, on real time. A service may still change the world (move an actor in a cutscene, spawn, remove): the pause stops actors, not services.
- Sounds: `game.pause()` never stops or pauses sounds. Frozen actors start no new ones. Services may play sounds and music. (The editor's own pause, Esc, and ■ keep stopping all sound, as today.)

### 10.3 World time in a service

A service that must follow world time (a day cycle, crop growth, a poison timer) reads `time.ms` instead of counting its own `wait()`s:

```ts
// services/daylight.ts
export default class Daylight extends Service {
  get hour() { return (time.ms / 10_000) % 24 }   // a game hour per 10 s of world time
}

// game code, not engine: waiting on world time from a service
function* worldWait(ms: number): Script {
  const end = time.ms + ms
  yield until(() => time.ms >= end)
}
```

The rule of thumb to document in the README: if it should stop when the game pauses, it is part of the world, so it is an actor or reads `time.ms`.

### 10.4 `game.darkness`

Unchanged: a number the game sets, usually from a service's script (a fade steps it once per few updates).

## 11. The start, the update and the frame, step by step

Everything runs synchronously. The runner (`runtime/runner.ts`) calls `update()` 60 times per second of game time and draws one frame per display refresh, with the same catch-up and dropped-time behavior as today; its async queue, `nextTask` and the `unhandledrejection` hook are removed.

### 11.1 Start of a Play (and `game.restart()`)

1. Load settings, palette, sprites, tiles, fonts, sounds and maps (as today), and the saves (section 14). Reset the clocks to 0, the camera, `game.darkness` to 0, and seed `random` (section 14).
2. Import `game.js`. Modules' top-level code runs; it may not change the world (section 4).
3. Register actors and services, with their checks (no `update`, only `game` draws, headers valid).
4. Construct every service, in file-name order (8.2).
5. Run each service's `create()`, in file-name order. Scripts they start run until their first `yield`.
6. Construct every placed actor (6.3 steps 1 to 4), maps by name, actors in file order. Validate ids and links (section 7).
7. Run each placed actor's `create()`, in the same order.
8. Draw the first frame. If `camera.follow` was called, the camera starts on its target.

`game.restart()` does exactly what ■ then ▶ does, without leaving play mode. When called, it ends the calling script at once (like `return`, without running `finally` blocks) and skips the rest of the current update. Before the next update, the runner throws everything away (actors, services, scripts, pause holds, motion, sounds) and runs steps 1 to 8 again, re-importing `game.js` from a fresh module URL so module top-level state is reset too. The re-import is the runner's own asynchronous step between updates; no game code waits on it. `lucarne.step(n)` keeps counting its updates across a restart.

### 11.2 One update

1. **Begin**: the update counter advances; motion bookkeeping starts (today's `startUpdate`).
2. **Paused?** Note whether a pause hold exists now. This decides whether the world's clock counts this update.
3. **Wake phase** (9.6): take the waiting scripts as they are, in wait order. First resume the `press()` waiters whose button was newly pressed, then every other waiter whose wait is satisfied. Actors' scripts are skipped for the whole update when a hold existed at step 2, and for the rest of the phase as soon as a hold starts during it. A hold released during the phase does not unfreeze actors before the next update: the press that closes a menu never also reaches the hero. Each resumed script runs until its next `yield` or its end. What scripts change belongs to this update and is drawn smoothly, as today.
4. **Camera**: if the world was not paused at step 2, the camera follows its target.
5. **End**: compute the frame-to-frame motion (`lastStep`), drop removed actors from the internal lists, advance world time if the world was not paused at step 2, and end the update.

There is no actor loop: what actors do each update is their scripts resumed in step 3.

### 11.3 One frame

1. `game.draw()` (the `game` service), through the camera: the ground, world time.
2. The maps under the actors.
3. Actors' `draw()` and the placed sprites, sorted by `y`, interpolated between updates (unchanged).
4. The maps' tiles drawn above actors.
5. `game.ui()`, on the screen itself, real time.

The frame is the draw phase: changing the world, starting scripts, emitting signals, pausing, writing saves or calling `random()` during it throws (section 15).

## 12. Animation

Drawing a sprite loops it on its own, as today. When timing matters, code creates an animation object: a sprite plus its own clock. Actors have no built-in animation, frame or `look`.

### 12.1 Three levels

1. **Looping, no code**: `screen.sprite(sprite('coin'), 0, 0)` plays the sprite's frames in a loop: on world time in `draw()`, on real time in `ui()` (today's behavior, kept).
2. **Switching**: `body = animation(sprite('hero-idle'))`, then `this.body.play(sprite('hero-walk'))` in a script, and `screen.sprite(this.body, 0, 0)` in `draw()`.
3. **Waiting**: `yield this.body.play(sprite('hero-attack'))` waits until it has played once; `yield this.body.shows(1, sprite('hero-walk'))` waits for that frame (a footstep).

### 12.2 API (`runtime/animation.ts`)

```ts
function animation(s: Sprite, options?: { speed?: number }): Animation

interface Animation {
  readonly sprite: Sprite        // what it plays now
  readonly frame: number         // the frame to show now, from 0
  speed: number                  // 1 normal, 2 twice as fast, 0 holds the frame
  play(s: Sprite, options?: { speed?: number }): Waitable
  shows(frame: number, s?: Sprite): Waitable
}
```

- **Its clock** is chosen when it is created: world time when created by an actor (a field, `create()`, a script or a method of an actor), real time when created by a service. Creating one at module top level throws: "create an animation in a field or a method". In the editor's pictures, its clock reads 0.
- **`frame`** is computed when read: `sprite.frameAt(position)`, where the position is the animation time played so far. It is never advanced by an update, so `draw()` can read it without changing anything, and it holds still during a pause on world time.
- **`play(s)`** with a different sprite makes `s` current and restarts at frame 0. With the sprite already playing it does nothing, so calling it every update is fine. `options.speed` sets the speed in the same call. It returns a waitable: `yield anim.play(s)` resumes at the start of the first update after `s` has played through once from that call. If another `play()` replaces `s` first, the waiter resumes at the next update. The animation keeps looping after one pass until code plays something else.
- **`shows(n, s?)`** resumes at the start of the first update at or after the moment frame `n` begins (of `s` when given, else of whatever is playing). The engine computes frame starts from positions, so a frame shorter than an update is never missed. A frame number outside the sprite throws.
- **`speed`**: changing it never makes the animation jump. The engine re-anchors the clock at that moment (position so far stays, only the rate changes). Setting the same speed does nothing. `0` holds the current frame; a negative speed throws. Waits scale with it: an attack at speed 2 finishes in half the time.
- **Frame durations** come from the sprite's file (`frames[].duration`), as set in the editor; `speed` multiplies them.

### 12.3 Drawing

- `screen.sprite(anim, x, y, options?)` draws `anim.sprite` at `anim.frame`. Passing a `frame` option with an animation throws (it already has one).
- A layer that follows another animation passes its frame: `screen.sprite(this.hat, 0, -6, { frame: this.body.frame })`. When the layer has fewer frames than that number, it throws, naming both sprites ("hat-straw has 4 frames, frame 5 asked"): a layer made for an animation has that animation's frames.
- A sprite drawn without `frame` loops on its own (level 1), independent of any animation.

### 12.4 Example

```ts
export default class Slime extends Actor.with({ speed: number(0.5) }) {
  body = animation(sprite('slime'))

  create() { this.start(this.chase()) }

  *chase(): Script {
    for (;;) {
      const hero = find(Hero)
      const running = hero !== null && Math.abs(hero.x - this.x) < 48
      this.body.speed = running ? 2 : 1             // wobble twice as fast
      if (hero) this.move(Math.sign(hero.x - this.x) * this.speed * (running ? 2 : 1), 0)
      yield wait()
    }
  }

  draw() { screen.sprite(this.body, 0, 0) }
}
```

## 13. Maps, activity and touching

Every actor always runs; the engine never puts actors to sleep. It gives the building blocks for an actor to decide, and a convention for touching that keeps passive actors free.

### 13.1 What runs where

- **No engine sleeping.** All actors' scripts run every update wherever they are (except during a pause). At pixel-art scale this costs nothing measurable, keeps one rule, keeps saves simple and keeps `lucarne.step` identical to play.
- **`camera.map: string | null`** (getter): the name of the map the camera is in (today's internal `cameraMapName()`, made public). The camera stays inside the map of the actor it follows, so this is the room the player is in.
- **`actor.map`** (6.5): the map under the actor's feet.
- **`camera.moved: Signal`**: emitted by the engine in step 4 of an update (11.2) when `camera.map` changes. Waiters resume at the start of the next update. Not emitted at the start of a Play.

```ts
*patrol(): Script {
  for (;;) {
    yield until(() => this.map === camera.map)   // asleep until the player enters this room
    yield* walkTo(this, this.post)
    yield wait(120)
  }
}

*reset(): Script {
  for (;;) {
    yield camera.moved                           // the player left: back to the post
    if (this.map !== camera.map && this.post) this.place(this.post.x, this.post.y)
  }
}
```

An NPC with a daily schedule simply does not wait on either, and keeps living in its room.

### 13.2 Touching

`actor.touching(Type?)` (6.7) returns the actors whose box overlaps this actor's box (feet when an actor has no box), in creation order, excluding itself.

The convention to document in the README: **whoever moves does the checking; passive things only have methods.**

```ts
// actors/hero.ts, inside the hero's control loop
for (const coin of this.touching(Coin)) coin.collect()
for (const enemy of this.touching(Enemy)) this.hurt(enemy.damage)

// actors/coin.ts: no script at all
collect() { use(Inventory).add(1); this.remove() }
```

Coins, chests, signs and spikes cost nothing per update. Things that truly wait (a trigger zone, a pressure plate) have one script: `yield until(() => this.touching(Hero).length > 0)`.

## 14. Saves, game flow and randomness

The engine stores saves, restarts the world and provides seeded randomness. What goes in a save, when to save, title screens and menus are game code.

### 14.1 Saves (`runtime/saves.ts`)

```ts
saves.write('slot1', { coins: 12, collected: ['k3f9a2x1'], at: { map: 'town', x: 40, y: 96 } })
saves.read('slot1')      // that value (a deep copy), or null
saves.list()             // ['settings', 'slot1'], sorted
saves.remove('slot1')
```

- **A key and a JSON value, nothing else.** Keys are non-empty strings of at most 64 characters. The engine never looks inside a value; slots, autosave and format versions are the game's (a game that changes its save format stores a `version` and converts old saves itself).
- **Synchronous.** Every save of the game is loaded before `game.js` is imported (11.1 step 1), so `read` returns at once. `write` and `remove` update memory immediately (a `read` right after sees the change) and persist in the background.
- **Only plain JSON goes in.** `write` throws on anything that would not come back identical: functions, `undefined`, `NaN` and infinities, cycles, class instances (any object whose prototype is not `Object.prototype` or `Array.prototype`), and with its own message on an actor or a service: "save the actor's id, not the actor". A value over 1 MB once serialized throws.
- **Atomic per key**: a write interrupted by the browser closing leaves the previous value.
- **Where**: in the editor (Mac and iPad), IndexedDB, one store per game (named after the game), never in the game folder and never synced. Saves survive Play, ■, reloads and `game.restart()`. A future exported game will use its own store, separate from the editor's.
- **When**: `write` and `remove` are allowed in scripts, `create()` and methods called from them; in `draw()`, `ui()`, an `until` condition or at module top level they throw. `read` and `list` work anywhere.
- **A persistence failure** (storage full, denied) does not stop the game: memory keeps the value, and the editor shows the error in the play bar and the console.
- **Editor**: the play bar gets a **Saves** menu listing the keys, each deletable, with **Clear all**.

### 14.2 Game flow

- `game.restart()` (11.1) is the only engine operation for game flow. It may be called from any script; called during the start sequence (any `create()`), in `draw()`, `ui()` or at module top level it throws.
- The pattern to document in the README: going back to the title is always a restart, so the title and loading always run on a fresh world, and loading only applies differences.

```ts
// services/title.ts
export default class Title extends Service {
  create() { this.start(this.menu()) }      // every Play and every restart begins here
  *menu(): Script {
    game.pause()                            // the world waits behind the title
    const pick = yield* use(Menus).choose(['New game', 'Continue'])
    if (pick === 1) use(Progress).load('slot1')
  }                                         // ends: the pause is released, play starts
}

// services/progress.ts
load(slot: string) {
  const s = saves.read(slot) as SaveData | null
  if (!s) return
  use(Inventory).coins = s.coins
  for (const id of s.collected) byId(id)?.remove()
  find(Hero)!.place(s.at.x, s.at.y)
}

// when the hero dies, in its script
yield* use(Dialogue).say('Game over')
game.restart()
```

### 14.3 Randomness (`runtime/random.ts`)

- `random(): number` returns a number in \[0, 1) from a seeded generator (sfc32: four 32-bit words of state). Integers in a range or a random item of a list are one-liners the game writes.
- `random.state` reads as a JSON-safe array of four numbers and can be set to one (validated: four integers in \[0, 2³²)). A game that wants the same loot after a reload saves it; others do not.
- **Seeding**: each Play and each `game.restart()` seeds from a fresh 32-bit seed chosen by the runner (from `crypto.getRandomValues`, which is engine code), expanded into the state. `lucarne.play({ seed })` and the URL `?play&seed=42` fix it. The current seed is shown in the play bar, returned by `lucarne.seed()`, and printed under every game error so it can be reproduced.
- `random()` throws in `draw()`, `ui()` and `until` conditions: drawing must never change the sequence. At module top level it is allowed (the seed is set before the import).
- `Math.random` is a build error (5.3).

## 15. Errors: every loud failure

The engine tracks one current phase and checks it at every operation that changes the game. Every runtime error stops the game (as errors do today), names the actor (`guard k3f9a2x1` or `guard (spawned)`) or service (`service dialogue`), keeps the original stack, and ends with the seed (`seed 1234567`).

### 15.1 Phases

Keep one internal `phase` value, set by the engine around every call into game code: `top-level` (importing `game.js`), `start` (the start sequence, 11.1), `update` (the wake phase and everything it calls), `condition` (an `until` function), `draw` (`game.draw()` and actors' `draw()`), `ui` (`game.ui()`), `picture` (the editor's pictures, 6.8). One helper per rule below checks it.

### 15.2 What may run where

| Operation | Allowed in | Message elsewhere (gist) |
| --- | --- | --- |
| `spawn`, `remove`, `move`, `place`, setting `x`/`y`/`box` | `start`, `update` | "\<op> during draw: draw() and ui() only draw" / "\<op> at the top of a file: do it in create() or a script" / "an until() condition only reads" |
| `start(script)`, `signal.emit()` | `start`, `update` | same messages |
| `saves.write`, `saves.remove` | `start`, `update` | same messages |
| `game.restart()` | `update`, inside a script | "game.restart() works in a script" |
| `game.pause()`, `game.resume()` | `update` or `start`, inside a script owned by a service | 10.2 messages |
| `wait()`, `press()` | while the engine runs a script | "wait() only works in a script: yield wait(30) inside a function\* started with start()" |
| `random()` | everywhere except `draw`, `ui`, `condition` | "random() while drawing would change the game: draw from values set in a script" |
| `use(X)` | everywhere except `top-level` | "use() at the top of a file: call it in a field or a method" |
| `animation(s)` | everywhere except `top-level` | "create an animation in a field or a method" |
| `screen.*` | `draw`, `ui`, `picture` (as today) | unchanged |

In `picture`, world changes, `start`, `emit`, `random`, saves writes and `use` of real services are never reached because `create()` is not called; if a field initializer does one, the picture fails with that error and shows as a red frame (6.8).

### 15.3 Other runtime errors

| Situation | Message (gist) |
| --- | --- |
| `new Hero()` | "never new: spawn(Hero, values) or place it on a map" (unchanged) |
| An actor or service class defines `update` | "Actors have no update(): start a script in create() (a loop with yield wait() runs every update)" |
| A service other than `game` defines `draw` or `ui` | "only services/game.ts draws: add this to its ui()" |
| A header key that is not a declaration, a sprite or `box` | 6.2 message |
| A subclass redeclares a key with another kind | "\<key> is a number in Guard and a text in Boss" |
| `move`/`place`/`start`/`touching` on a removed actor | "\<actor> was removed: keep its id, or check .removed" |
| A script yields something else | 9.3 message |
| `start(fn)` with a function, or a generator already started | 9.2 messages |
| A `finally` block yields while its script is stopped | "a finally block cannot wait" |
| `wait(n)` with `n` not a whole number ≥ 1 | "wait(n) takes a whole number of updates, 1 or more" |
| Animation: negative speed; `shows(n)` outside the sprite; `frame` option with an animation; a layer with too few frames | 12.2 and 12.3 messages |
| `saves.write` with a non-JSON value, an actor, over 1 MB | 14.1 messages |
| A placed actor without an id, duplicate ids, a broken or wrong-class link | 7.1 and 7.2 messages |
| A map value unknown, of the wrong kind, or outside a `oneOf` | today's message, naming the map and the variable |
| `NaN` position or box | today's message, naming the actor |
| A `use()` cycle during construction, `use()` of a class that is not a service | 8.2 messages |
| Setting `game.paused` | "game.paused is read-only: call game.pause() in a service's script" |
| `random.state` set to an invalid value | "random.state is four whole numbers from 0 to 2^32 − 1" |
| A script throws | the error itself, with its owner, stack and seed (9.5) |

## 16. AI handle and editor changes

The AI must be able to see everything the new model adds: services, pause holders, saves, the seed and type errors.

### 16.1 `window.lucarne` in play mode

| Function | Change |
| --- | --- |
| `await lucarne.step(n, buttons)` | Unchanged contract. Its result adds `paused: boolean`. Works across `game.restart()` (11.1). |
| `lucarne.actors()` | Each entry adds `id` (or `null`) and `map`. Values: the declared values, then the JSON-safe plain fields (an actor as `{ actor, id }`, an animation as `{ sprite, frame, speed }`, a signal as `"signal"`). |
| `lucarne.services()` (new) | `{ <name>: { <field>: value } }` for every service, same conversions. |
| `lucarne.scripts()` | Each entry: `{ by: 'guard k3f9a2x1' \| 'service dialogue', waiting: 'wait 12' \| 'press action' \| 'until' \| 'signal' \| 'script' \| 'play hero-attack' \| 'shows 1' }`. `wait` shows the updates left. |
| `lucarne.pause()` (new) | `{ paused, holders: ['service dialogue'] }`. |
| `lucarne.saves()` (new) | Every save as `{ key: value }`. `lucarne.saves.set(key, value)`, `lucarne.saves.remove(key)` and `lucarne.saves.clear()` change them (outside the game's phases, between steps). |
| `lucarne.seed()` (new) | The current seed. |
| `await lucarne.play({ seed? })` (new) | Starts the game again from scratch (as ■ then ▶), with that seed when given. `?play&seed=42` does the same from the URL. |
| `lucarne.typeErrors()` (new) | `[{ file, line, col, message }]` from the last `tsc` run (5.4); `[]` on the iPad. |
| `lucarne.ui()`, `lucarne.camera()`, `lucarne.picture()`, `lucarne.timings()` | Unchanged (`camera()` already returns `map`). |

Update the game folder's `CLAUDE.md` template, if `lucarne dev` writes one, and the README section "Driving a game from a script".

### 16.2 Editor

- **`actortypes.ts`**: read each actor's schema from its class; build pictures as in 6.8 (Objects tab with defaults; each placed actor with its own values).
- **Inspector rows** by kind: number, text, flag (a switch), lines, place (unchanged), `oneOf` (a dropdown of its options), `link` (target shown as `door · house`, ↗, **Pick** limited to actors of the declared class, ↺), `sprite` (a picker listing the game's sprites with thumbnails). Values set on the map are bold with ↺, as today. Several selected actors of the same class edit together; differing values show `—`.
- **Ids**: assign, keep and repair as in 7.1 (placing, pasting a copy, ⌘D, moving, cutting and pasting, map moves and renames, loading maps without ids).
- **Link arrows**: a selected actor shows arrows to its link targets like places; **Links** (bottom left) shows every place and link arrow; dangling links in red.
- **Play bar**: a type-error count (5.4), the seed (14.3) and the **Saves** menu (14.1).
- **Night scene**: shown when the game has no file in `actors/`, `services/` or `code/` (today: no code).
- **Settings, pixel, music and sound editors, GitHub sync**: unchanged.

### 16.3 The Code page

A code editor inside the editor, on the Mac, with real language features from TypeScript 7's own language server: the same compiler that blocks Play, so the page and the build never disagree.

**Place and layout**

- A new page `code`, labeled **Code**, last in the menu and in the editor switcher: Pixels | World | Music | Sounds | Code (`editor/src/menu.ts`).
- Mac only: shown when the storage is the local server. On the iPad the page, its switcher entry and the World page's Code button are hidden (the iPad has no source files).
- On the right, the files as a list like the sprite list, grouped **Services**, **Actors**, **Code** (`code/` with its subfolders), each group with **+**. Only `.ts` files of `services/`, `actors/` and `code/` are listed; `tsconfig.json`, `lucarne.d.ts` and `game.js` are not.
- In the middle, the open file. At the bottom, the errors panel (below). Above the code, the build status: Building…, Ready, or the number of errors.

**Editing**

- CodeMirror 6 (`codemirror`, `@codemirror/lang-javascript` in TypeScript mode, `@codemirror/lsp-client`), monospace, in the editor's own colors, light and dark.
- **Language server**: a new `server/lsp.mjs` spawns `tsc --lsp --stdio` (the engine's TypeScript 7) in the game folder when a Code page connects, kills it when the page disconnects, restarts it if it dies, and relays JSON-RPC both ways over Vite's websocket (custom event `lucarne:lsp`), next to `lucarne:change`.
- **Features** through the client: completion (the engine API and the game's own classes), types on hover, signature help, errors underlined live as you type, go to definition (⌘-click, F12; into `lucarne.d.ts` too, opened read-only), find references (⇧F12, a list in the bottom panel), rename symbol across files (F2), toggle comment (⌘/).
- **Format** (⇧⌥F): the language server's formatting with one fixed style matching the repository's: 2 spaces, no semicolons. No settings. Never automatic.
- **Saving**: like every other page, about 0.4 s after the last keystroke, through the server's existing writes with the base-version check. The server's watcher then rebuilds and type-checks as today. ⌘S is swallowed (no browser save dialog). ⌘↵ plays, or shows the errors instead (5.4).
- **Undo**: each file has its own CodeMirror history while the editor stays open; ⌘Z in the code goes there, not to the editor's global history (`history.ts`). File creation, renaming and deletion are in the global history (below).
- **Outside changes** (the AI, VS Code, git): the open file reloads in place, keeping cursor, selection and scroll. A conflict follows the existing rule: the file on disk wins, ⌘Z brings back what was typed.

**Files**

- **+ in Actors** asks for a name (lowercase, `-` and `_`, unique) and creates `actors/<name>.ts` with only what makes it valid: `import { Actor } from 'lucarne'`, an empty line, `export default class <Name> extends Actor {}` (`<Name>` in PascalCase from the file name). **+ in Services** does the same with `Service`. **+ in Code** asks for a path under `code/` and creates an empty file. Nothing else is written into new files.
- **Rename** (from the list): renames the file and its class together (5.3), through the language server: the import updates (`workspace/willRenameFiles`) and the class rename (`textDocument/rename` on the class name) are applied to every file of the game. Renaming an actor also renames it in every map that places it (`"actor": "<name>"`). The whole rename is one entry in the editor's global undo. So one rename changes the file, the class, every import, every use and every map at once. A rename done outside the editor (the AI, VS Code, git) that changes only the file is caught by the build rule of 5.3, which says what to fix.
- **Delete** (from the list) asks for confirmation; for an actor still placed on maps, the dialog says how many times, and those places show as red frames until removed (today's behavior for a missing actor). One undo brings the file back.

**Errors and jumps**

- **The errors panel** lists build errors, build-rule errors (5.3) and type errors as `file:line:col message`, live. A click opens the file at that position. The same list shows when Play is refused.
- **Runtime errors**: the build emits a source map for `game.js` and keeps it in memory on the server (`GET /__lucarne/build/map`, not written to disk, not committed). When the game stops with an error, the editor maps each `game.js` frame of the stack to `file:line:col` and shows them as links; clicking the error opens its first game frame. (`Error.stack` is never source-mapped by browsers, so the editor does it.)
- **World page**: with actors of one class selected, a **Code** button opens `actors/<name>.ts`. A red actor frame (a `draw()` error, 6.8) links to the line.
- **⌘P** opens any listed file by name, from any page on the Mac.

**Out of this page**: showing the game next to the code (play mode keeps the whole window).

## 17. What is removed, and what is out of scope

### 17.1 Removed outright

- `Actor.update()`, the per-update actor loop, and the rule that actors created during an update wait for the next one.
- `game({ start, draw, ui })`, `GameConfig`, `start()`, and `code/main.ts` as a special file (`MAIN_FILE` in `server/layout.mjs`).
- The writable `game.paused` boolean (now a read-only getter, 10.2).
- Promise-based scripts: `async` functions as scripts, `wait`/`press` returning promises, `wakeScripts`' microtask settle loop (`SETTLE_STEPS`), `setRunning(class)`.
- In the runner: the async update queue, `onRejection`, `isGameError`, `nextTask`.
- In `values.ts`: `kindOf`, `variablesOf`, `NOT_VARIABLES`, the `place()` marker object, `nowhereToNull`, `isNowhere`.
- In `world.ts`: the `Object.defineProperties` accessors with `declare`, the delete-and-reassign workaround in `construct`, removal at the end of the update.
- `registerActors` from the game-facing `runtime/index.ts` (it moves to an internal entry used by `game.js` and the editor).

### 17.2 Documentation to rewrite

- **README**: "Playing" (the example actor and `code/main.ts`), "Actors", "Variables" (now declarations), "Places" (with `place()` in the header; add links), "Sprites" (the footstep example becomes `shows()`), "Text and UI" (services, `ui()` in `services/game.ts`, scripts as generators, pause), "Sounds" (pause behavior, 10.2), "Driving a game from a script" (16.1), "Game files" (section 4), and the code layout list under "Development". Add sections for services, scripts, animation, saves and randomness.
- **`CLAUDE.md`** ("The code declares, the editor sets"): declarations live in the class header; `box` is set in the header; services are the only singletons; scripts are the only way to run over time; an actor with no `draw()` draws nothing. Keep "no components" and "reuse through inheritance and code/".

### 17.3 Out of scope: do not build

- `Service.with` and game-wide values in Settings.
- A desktop app, in-browser coding, type stripping in the browser, an iframe sandbox, publishing or exporting games.
- A test framework for games, onboarding or new-game templates beyond `tsconfig.json` and `lucarne.d.ts`.
- Showing the game and the code side by side (play mode keeps the whole window).
- Same-update settling of reactions, engine-side sleeping of far actors, `camera.sees()`.
- Declaration kinds beyond the eight of 6.2 (no ranges, colors, enums of numbers).
- Automatic whole-world snapshot saves (scripts are generators, which JavaScript cannot serialize).

## 18. Implementation order, tests and acceptance

Work on a branch named `runtime-redesign`, in the order below, keeping `npm run typecheck` and `npm test` green at the end of each step. Commit per step.

### 18.1 Order

1. Read `CLAUDE.md`, the README and the files of section 3.
2. **Declarations**: `values.ts` helpers, `Actor.with` and its types, schema reading, `checkValues`.
3. **Scheduler**: `scripts.ts` as generators, handles, waitables, signals, phases (15.1), errors with owners.
4. **Actors**: `world.ts` construction order, real accessors, immediate `spawn` and `remove`, `touching`, `map`, `id`, `byId`, links; the update sequence of 11.2; the synchronous runner.
5. **Services**: `services.ts`, `use`, construction and creation order, `services/game.ts` draw and UI, the start sequence of 11.1.
6. **Time and pause**: holds, frozen actors, clocks.
7. **Animation**: `animation.ts`, `screen.sprite` with animations and layers.
8. **Saves, randomness, restart**: `saves.ts` (IndexedDB; an in-memory store under node), `random.ts`, `game.restart()` with re-import.
9. **Build**: `services/` registration, the rules plugin (5.3), `tsc` after builds (5.4), `tsconfig.json` and `lucarne.d.ts` written by `lucarne dev` (5.1, 5.2). Move `typescript` from `devDependencies` to `dependencies`, since `lucarne dev` runs it in game folders.
10. **Editor**: `actortypes.ts`, inspector kinds, ids, links, play bar, the AI handle (16.1, 16.2), then the Code page (16.3): the language server bridge, the page, the source map.
11. **Fixtures and docs**: rewrite `scripts/fake-game.mjs` and `bench/gamecode.mjs` to the new API (its 15,000 actors: a share with a loop script, most with none), the README and `CLAUDE.md` (17.2).
12. **The example game** of section 19 as a test fixture, played by tests.

### 18.2 Tests to write (vitest)

- **Declarations**: every kind's type (a fixture type-checked with `tsc`, using `// @ts-expect-error` for the expected errors: a `oneOf` compared with a value outside it, `yield 5` in a `Script`, a field named `x` (TS2610), `spawn` with an undeclared key); schema order with inheritance; redeclaring with another kind; map values validated, `oneOf` included.
- **Construction**: field initializers see map and `spawn` values; all placed actors exist before any `create()`; links resolve in `create()`; `new` throws.
- **Spawn and remove**: `create()` runs before `spawn` returns; a script started in `create()` has run to its first `yield`; after `remove()` the actor is in no query, its `finally` blocks have run, and `move` throws; removing oneself from a script ends it at once.
- **Scheduler**: wait order; `press()` waiters first and the press taken (`input.pressed` false after); `until` checked from the next update only; a signal wakes once per update and on the next one; handles; `yield sub()` equals `yield* sub()` with its return value; a wrong yield, `wait()` outside a script and a waiting `finally` throw; an error names the owner and the seed.
- **Pause**: only a service's script can pause; the hold ends with its script, however it ends; two holders; frozen actors' `wait(n)` resumes after n world updates; `time.ms` stops and `time.uiMs` runs; services keep running and may move actors.
- **Services**: file-name order; on-demand construction and the cycle error; fresh instances after `game.restart()`; `update`, `draw` and `ui` checks.
- **Animation**: `frame` from durations; `play` restart rules; `yield play()` after one pass and when replaced; `shows(n)` never misses a frame shorter than an update; changing `speed` never jumps; speed 0 holds; world clock for actors, real clock for services.
- **Saves**: read after write; every validation error; persistence across `game.restart()` and a new Play (fake store).
- **Randomness and determinism**: the same seed gives the same sequence and identical `lucarne.actors()` after the same `step` calls; `random.state` round-trips through a save; `random()` throws in `draw()`.
- **Restart**: the world is rebuilt, module top-level state is reset, `step` counts across it.
- **Build rules**: each rule of 5.3 rejects with file, line, column and message; allowed neighbors pass (a loop with `break`, `yield` in a nested loop, a local variable named `Date`).
- **Editor logic**: id assignment and keeping (7.1), inspector rows per kind, dangling links; the Code page's new-file contents, renaming an actor in every map, and mapping a stack through the source map to file, line and column.

### 18.3 Acceptance

- `npm run typecheck`, `npm test` and `npm run build` pass.
- The example game of section 19 type-checks with zero errors against `lucarne.d.ts` and the tsconfig of 5.1, and a test plays it with `lucarne.step`: title, new game, walk to the chest, open it, talk to the guard, save, restart, continue, and the chest is still open.
- `npm run bench` runs on the rewritten fake game. Report update and frame times next to the numbers on `main` in the pull request description. If an update with 15,000 actors is more than 1.5 times slower, report it with a profile instead of changing the design.
- The README and `CLAUDE.md` describe only the new API. A search for `update()`, `game.paused =`, ` async  `, ` await  ` and `code/main.ts` in the README finds nothing that describes game code.

## 19. Appendix: a complete example game

This game is the acceptance fixture (18.3). It must type-check with zero errors and play as described. It uses every main part of the model: declarations, placed actors with ids, services, the one UI render, generator scripts, pause held by a service, animation, touching, saves and restart through a fresh Play. The test fixture also needs the sprites `hero-idle`, `hero-walk` (4 frames), `guard`, `chest` (2 frames), `coin`, `panel`, and one map `room` placing a hero, a chest, a guard and a few coins, each with an id.

```ts
// services/inventory.ts
import { Service, signal } from 'lucarne'

export default class Inventory extends Service {
  coins = 0
  items: string[] = []
  changed = signal()
  addCoins(n: number) { this.coins += n; this.changed.emit() }
  addItem(item: string) { this.items.push(item); this.changed.emit() }
}
```

```ts
// services/dialogue.ts
import { Service, game, press, screen, sprite, wait, type Script, type ScriptHandle } from 'lucarne'

export default class Dialogue extends Service {
  text = ''
  shown = 0

  say(...lines: string[]): ScriptHandle { return this.start(this.show(lines)) }

  *show(lines: string[]): Script {
    game.pause()                                   // one pause for the whole conversation
    try {
      for (const line of lines) {
        this.text = line
        for (this.shown = 0; this.shown < line.length; this.shown += 0.5) yield wait()
        yield press('action')
      }
    } finally {
      this.text = ''
    }
  }

  render() {
    if (!this.text) return
    screen.panel(sprite('panel'), 4, 120, 312, 52)
    screen.text(this.text.slice(0, this.shown), 12, 128, '#f4f4f4', { width: 296 })
  }
}
```

```ts
// services/menus.ts
import { Service, input, screen, wait, type Script } from 'lucarne'

export default class Menus extends Service {
  options: string[] = []
  pick = 0

  *choose(options: string[]): Script<number> {
    this.options = options
    this.pick = 0
    try {
      for (;;) {
        if (input.pressed('up')) this.pick = (this.pick + options.length - 1) % options.length
        if (input.pressed('down')) this.pick = (this.pick + 1) % options.length
        if (input.pressed('action')) return this.pick
        yield wait()
      }
    } finally {
      this.options = []
    }
  }

  render() {
    this.options.forEach((o, i) => screen.text(`${i === this.pick ? '>' : ' '} ${o}`, 120, 80 + i * 12, '#f4f4f4'))
  }
}
```

```ts
// services/progress.ts
import { Service, byId, find, saves, use } from 'lucarne'
import Inventory from './inventory'
import Hero from '../actors/hero'
import Chest from '../actors/chest'

interface SaveData { version: 1; coins: number; items: string[]; opened: string[]; at: { x: number; y: number } }

export default class Progress extends Service {
  opened: string[] = []                           // ids of the chests opened

  save() {
    const hero = find(Hero)!
    const inv = use(Inventory)
    const data: SaveData = { version: 1, coins: inv.coins, items: inv.items, opened: this.opened, at: { x: hero.x, y: hero.y } }
    saves.write('slot1', data)
  }

  load() {                                        // always on a fresh world: only apply differences
    const s = saves.read('slot1') as SaveData | null
    if (!s) return
    const inv = use(Inventory)
    inv.coins = s.coins
    inv.items = [...s.items]
    this.opened = [...s.opened]
    for (const id of s.opened) byId(id, Chest)?.showOpen()
    find(Hero)!.place(s.at.x, s.at.y)
  }
}
```

```ts
// services/title.ts
import { Service, game, use, type Script } from 'lucarne'
import Menus from './menus'
import Progress from './progress'

export default class Title extends Service {
  create() { this.start(this.menu()) }            // every Play and every restart begins here

  *menu(): Script {
    game.pause()                                  // the world waits behind the title
    const pick = yield* use(Menus).choose(['New game', 'Continue'])
    if (pick === 1) use(Progress).load()
  }                                               // ends: the pause is released
}
```

```ts
// services/hud.ts
import { Service, screen, use } from 'lucarne'
import Inventory from './inventory'

export default class Hud extends Service {
  render() { screen.text(`${use(Inventory).coins} coins`, 4, 4, '#f4f4f4') }
}
```

```ts
// services/game.ts
import { Service, screen, use } from 'lucarne'
import Hud from './hud'
import Dialogue from './dialogue'
import Menus from './menus'

export default class Game extends Service {
  draw() { screen.clear('#1a1c2c') }
  ui() { use(Hud).render(); use(Dialogue).render(); use(Menus).render() }
}
```

```ts
// actors/hero.ts
import { Actor, actorsIn, animation, camera, input, number, screen, sprite, wait, type Script } from 'lucarne'
import Coin from './coin'
import Chest from './chest'
import Guard from './guard'

export default class Hero extends Actor.with({ box: sprite('hero-idle').box, speed: number(1.25) }) {
  body = animation(sprite('hero-idle'))
  flip = false

  create() {
    camera.follow(this)
    this.start(this.control())
  }

  *control(): Script {
    for (;;) {
      const moving = input.x !== 0 || input.y !== 0
      this.body.play(sprite(moving ? 'hero-walk' : 'hero-idle'))
      if (input.x !== 0) this.flip = input.x < 0
      this.move(input.x * this.speed, input.y * this.speed)
      for (const coin of this.touching(Coin)) coin.collect()   // whoever moves checks
      if (input.pressed('action')) this.interact()
      yield wait()
    }
  }

  interact() {
    const near = { x: this.x - 12, y: this.y - 12, width: 24, height: 24 }
    actorsIn(near, Chest)[0]?.open()
    actorsIn(near, Guard)[0]?.greet()
  }

  draw() { screen.sprite(this.body, 0, 0, { flipX: this.flip }) }
}
```

```ts
// actors/coin.ts: no script, no box
import { Actor, screen, sprite, use } from 'lucarne'
import Inventory from '../services/inventory'

export default class Coin extends Actor {
  collect() { use(Inventory).addCoins(1); this.remove() }
  draw() { screen.sprite(sprite('coin'), 0, 0) }
}
```

```ts
// actors/chest.ts
import { Actor, screen, sprite, text, use } from 'lucarne'
import Inventory from '../services/inventory'
import Progress from '../services/progress'

export default class Chest extends Actor.with({ box: sprite('chest').box, item: text('key') }) {
  isOpen = false

  open() {
    if (this.isOpen) return
    this.showOpen()
    use(Inventory).addItem(this.item)
    if (this.id) use(Progress).opened.push(this.id)
  }

  showOpen() { this.isOpen = true }

  draw() { screen.sprite(sprite('chest'), 0, 0, { frame: this.isOpen ? 1 : 0 }) }
}
```

```ts
// actors/guard.ts
import { Actor, animation, lines, screen, sprite, use, type Script } from 'lucarne'
import Dialogue from '../services/dialogue'
import Progress from '../services/progress'

export default class Guard extends Actor.with({
  box: sprite('guard').box,
  face: sprite('guard'),
  lines: lines('Halt!', 'The chest is yours, traveler.', 'Your progress is saved.'),
}) {
  body = animation(this.face)
  talking = false

  greet() { if (!this.talking) this.start(this.talk()) }

  *talk(): Script {
    this.talking = true
    try {
      yield use(Dialogue).say(...this.lines)      // the guard freezes; the dialogue runs
      use(Progress).save()                        // a save point
    } finally {
      this.talking = false
    }
  }

  draw() { screen.sprite(this.body, 0, 0) }
}
```

**The acceptance play-through** (a test driving `window.lucarne` or the engine directly with the same calls):

1. `lucarne.play({ seed: 1 })`; step until `lucarne.pause().paused` is true and `lucarne.services().menus.options` is `['New game', 'Continue']`.
2. Press `action` (New game). The next update the world runs.
3. Hold the direction toward the chest until it is within reach; press `action`. `lucarne.services().inventory.items` contains `'key'`.
4. Walk to the guard; press `action`. Step through the three lines with `action` presses. `lucarne.saves().slot1.opened` contains the chest's id.
5. `lucarne.play({ seed: 1 })` again; choose Continue (`down`, then `action`). The chest draws open (`isOpen` true in `lucarne.actors()`), the inventory holds `'key'`, and the hero stands where it was saved.
6. Throughout, `lucarne.typeErrors()` is `[]`.
