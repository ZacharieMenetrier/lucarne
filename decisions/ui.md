# A game's UI

The engine gives a game what it cannot write itself, and nothing more (2026-11-26):

- `ui()` on the game service: called after every update for each player, it only draws, from
  what the game is now.
- `find(Hero)`, to get an actor from anywhere.
- Waits for scripts: `wait(n)`, `press(button)`, `until(fn)`, signals, `tap(area)`.
- `actor.frozen` and `game.frozen` (2026-12-05): plain booleans that freeze actors' scripts,
  waits and animations. Services are never frozen. Who freezes what during a dialogue or a menu
  is the game's code. There is **no engine pause**: the editor's Esc and ■/▶ are the editor's.

**Why:** every game wants its dialogue, menus and HUD differently. With online coop, one
player's dialogue must not stop the others' game, so a single pause cannot work.

**Rejected:** engine dialogue boxes, menus, panel or cursor sprite conventions, presets or
overridable defaults; `game.pause()`; an engine store (services hold state); waits tied to an
actor that stop when it is removed (an NPC leaving mid-conversation would leave its line on
screen forever).

**Simple means minimal.** In the editor as in the API, "simple" means the fewest controls,
marks and settings, never guides or safeguards for beginners (the Music page has no
highlighted "safe" rows). Badly made art or music with a minimal tool is the maker's.
