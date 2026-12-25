# Services and UI

## Services

A service is a singleton of the game: its global state and behavior (an inventory, the
dialogue, the title screen, the save points). One file each, `services/<name>.ts` (in folders if you like), its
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
  maps; its `ui()` the UI. Another service
  that defines `draw()` or `ui()` is refused. Without `services/game.ts`, the ground is the
  maps alone and there is no UI.
- A class in `code/` that extends `Service` is a build error: services live in `services/`.

## Text and UI

```ts
screen.text('Bonjour !', 8, 8, '#f4f4f4')                 // in the game's font
screen.text(long, 8, 8, '#f4f4f4', { width: 120 })        // wrapped at 120 pixels
font().measure('Bonjour !')                               // { width, height }
```

Text is stamped from the font's own pixels: the browser never draws it, so it is as crisp
as the sprites, on every device. There is no font in the engine: a game that writes brings
its own, in `fonts/`. With one font there, `font()` and `screen.text` use it; with several,
name one: `font('small')`.

Text **stands on its capitals**: `screen.text(t, x, y)` puts the top of its capitals on `y`,
whatever the font's cells hold above them. Accents (É) rise above `y`, descenders (g, p) hang
below the capitals' foot, and the lines are `font().lineHeight` apart (a cell's height).
`measure()` is the capitals' block: its width, and from the top of the first line's capitals
to the foot of the last line's. So a box with even padding around it looks even, in any font:

```ts
const size = font().measure(name)
screen.panel(sprite('frame'), x, y, size.width + 8, size.height + 8)
screen.text(name, x + 4, y + 4, '#f4f4f4')     // 4 pixels around the capitals
```

A font is only its image, `fonts/<name>.png`, and it sits on the board with the
sprites. Every font has the same characters in the same cells:
ASCII, Latin-1 (French accents among them) and a few more (`Œ œ € … ' " – ← ↑ → ↓ ♥`), 16
to a row. An empty cell shows faintly which character it is for; under the font being
edited, a line is written with it. Draw a character in its cell, in any color (text takes
the color the game writes it in), and it is in the font:

- a character starts at its first column of ink, and the next one starts one pixel after
  its last: redraw a letter wider and the text makes room for it;
- a line is one cell high, a space half a cell wide;
- the capitals A to Z say where text stands: draw them on the same rows, and keep the rows
  above them for accents and the rows under them for descenders;
- a character the font does not have (its cell is empty) is written as `?`.

For a language that needs other characters (Polish, Russian, Greek, Japanese), **Add
characters…**, in the font's menu in the list, takes a text, or an alphabet: each character the
font has no cell for gets one, in new rows under the others, to draw in. The font keeps what it
has, and `fonts/<name>.json` lists what was added, in the order of the cells. A font is 512
pixels high at most: with cells 12 high, that is 465 characters of its own.
A text written in Chinese or Japanese wraps between characters, since it has no spaces, and no
line starts with `。` or ends with `「`. The engine writes from left to right, one character
after the other: Arabic, Hebrew, Hindi and Thai need more than that.

**+** makes a font: blank, with cells of 8 × 8 pixels (drag a corner to change the size
of every cell), or a copy of a preset, each shown writing a line. The presets are free
pixel fonts that are the editor's, not the engine's (`editor/fonts/`): picking one copies
it into the game's `fonts/` with its license, to use or redraw.
They are [m5x7](https://managore.itch.io/m5x7) by Daniel Linssen (CC0: nothing asked)
and [Tiny5](https://github.com/Gissio/font_tiny5) (SIL Open Font License: free, the license
travels with it). **Import…**, in the same window, takes a pixel font file (.ttf, .otf, .woff)
together with its license file: it finds the size the font is drawn for and reads it pixel
by pixel. A font that is not made of pixels comes out as it can, to be fixed by hand.

## Texts

What the game says is in `texts.json`, in each of its languages, rather than in the code, and is drawn by its name:
`screen.text(screen.viewer.text('new-game'), 8, 8, '#f4f4f4')`. See [Texts](texts.md).

## The UI

The UI is the game's own code: the engine has no dialogue box, no menu and no HUD, since
every game wants them differently. It gives what a game cannot write itself:

- **`ui()`** of the game service (`services/game.ts`) draws the UI on the screen itself, over
  the world, in screen pixels, after every update, for each player, from what the game is now. It is the
  one UI render: other services expose their drawing as ordinary methods it calls, back to
  front, so the order of the UI is the order of the calls. It only draws. With a game's own
  `render.ts`, its `draw()` and `ui()` also set the frame's values with `screen.set`
  ([Rendering](rendering.md#values)).
- **Scripts** change values; `ui()` shows them (see [Scripts](scripts.md#scripts)).
- **Freezing** stops actors behind a menu, as the game decides (see [Freezing](scripts.md#freezing)).

```ts
// services/dialogue.ts: the game's dialogue, as it wants it
import { Service, game, players, press, screen, sprite, wait, type Script, type ScriptHandle, type TextName } from 'lucarne'

export default class Dialogue extends Service {
  says: TextName | null = null
  box = 0                                          // a box for each line of the text
  shown = 0

  say(text: TextName): ScriptHandle { return this.start(this.show(text)) }

  *show(text: TextName): Script {
    const boxes = players[0].text(text).split('\n')
    game.frozen = true                             // the world waits for the whole conversation
    try {
      this.says = text
      for (this.box = 0; this.box < boxes.length; this.box++) {
        for (this.shown = 0; this.shown < boxes[this.box].length; this.shown += 0.5) yield wait()
        yield press('south')
      }
    } finally {
      this.says = null
      game.frozen = false
    }
  }

  render() {                                       // called by the game service's ui()
    if (!this.says) return
    const words = screen.viewer.text(this.says).split('\n')[this.box] ?? ''
    screen.panel(sprite('panel'), 4, 120, 312, 52)
    screen.text(words.slice(0, this.shown), 12, 128, '#f4f4f4', { width: 296 })
  }
}

// actors/villager.ts
*talk(): Script {
  yield use(Dialogue).say(this.says)   // says: text('smith-hello') in its header
}
```
