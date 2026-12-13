# A game's UI

The engine gives a game what it cannot write itself, and nothing more (2026-11-26):

- `ui()` on the game service: called after every update for each player, it only draws, from
  what the game is now.
- `find(Hero)`, to get an actor from anywhere.
- Waits for scripts: `wait(n)`, `press(button)`, `until(fn)`, signals, `tap(area)`.
- `actor.frozen` and `game.frozen` (2026-12-05): plain booleans that freeze actors' scripts,
  waits and animations. Services are never frozen. Who freezes what during a dialogue or a menu
  is the game's code. There is **no engine pause**: the editor's Esc and ■/▶ are the editor's.
- **Text stands on its capitals** (2026-12-13): `screen.text`'s y is the top of the font's
  capitals, measured from its art (A to Z), and `measure()` is the capitals' block. A font's
  cells keep rows above the capitals for accents and below for descenders, and a game cannot
  know how many: with y at the top of the cell, every box was off by them.
- **A game writes its camera's feel** (2026-12-13): `camera.follow(actor, look?)` and
  `camera.offset`. The engine keeps the timing (`look` runs after every script, so it never
  lags an update) and the room (the actor's map holds the camera); the offset comes after the
  room's edges, so a one-screen room shakes too. Easing, looking ahead and shaking are the
  game's code.
- **`wait(0)` goes on at once** (2026-12-13): a computed delay reaches 0. A script that goes
  on through it a thousand times in one update is stopped there, not left to freeze the page.

**Why:** every game wants its dialogue, menus and HUD differently. With online coop, one
player's dialogue must not stop the others' game, so a single pause cannot work.

**Rejected:** a camera shake, lerp or dead zone in the engine; a follow function that gives a
point and lets that point's map hold the camera (looking ahead at a door would show the next
room); an offset clamped to the map; a font's baseline, ascent or descent as numbers to add (a game would still do the
arithmetic, and get it wrong); a line height set apart from the art; text alignment options
(`lineWidth` and `lines` center a line in one subtraction); engine dialogue boxes, menus,
panel or cursor sprite conventions, presets or overridable defaults; `game.pause()`; an
engine store (services hold state); waits tied to an actor that stop when it is removed (an
NPC leaving mid-conversation would leave its line on screen forever).

**Simple means minimal.** In the editor as in the API, "simple" means the fewest controls,
marks and settings, never guides or safeguards for beginners (the Music page has no
highlighted "safe" rows). Badly made art or music with a minimal tool is the maker's.
