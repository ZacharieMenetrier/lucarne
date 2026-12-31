# Input

## Input

What a player does, as the game reads it: a controller's buttons, and pointers on the
screen. The game never sees a key, a gamepad or an event.

The controller is a SNES pad, the same for every game: a D-pad, four face buttons, two
shoulders, select and start, all digital. The face buttons are named by where they are, not by
the letter printed on them, which differs between pads.

| Button | Keyboard (physical keys) | Gamepad | Xbox | PlayStation | Nintendo |
| --- | --- | --- | --- | --- | --- |
| `left` `right` `up` `down` | arrows, or A D W S | D-pad, left stick | | | |
| `south` | Space, or Z | bottom face button | A | ✕ | B |
| `east` | X | right face button | B | ○ | A |
| `west` | C | left face button | X | □ | Y |
| `north` | V | top face button | Y | △ | X |
| `l` `r` | Q, E | bumpers and triggers | LB/LT, RB/RT | L1/L2, R1/R2 | L/ZL, R/ZR |
| `select` | Shift | back | View | Create | − |
| `start` | Enter | start | Menu | Options | + |

- One layout for both ways a keyboard is played. With the mouse (aiming, clicking), the left
  hand is on W A S D, its thumb on Space, with Q and E beside it and X C V under it. With the
  arrows, the right hand is on them and the left on Z X C V and Space. The keys are places,
  not letters: on AZERTY, W A S D are Z Q S D. Esc is the editor's pause.
- `input.key(button)` is what is printed on that key on the player's own keyboard, for a
  prompt: `input.key('l')` is `'Q'` on QWERTY, `'A'` on AZERTY; `'south'` is `'Space'`, and the
  others are `'←'` `'→'` `'↑'` `'↓'`, `'Shift'` and `'Enter'`. Chrome, Edge and the desktop
  app know the keyboard's layout from the start. Safari and Firefox learn it from the keys
  pressed: one letter that only AZERTY prints there names all of them, and until
  then the names are QWERTY's. A guest online sends theirs.
- Every gamepad plays for the machine's player (one player per machine, see [Players](players.md#players)). A stick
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

## Rumble

```ts
input.rumble(0.8, 12)            // a hard hit: how hard (0 to 1), and for how many updates (1 to 300)
player.input.rumble(0.3, 6)      // another player's gamepad, online too
```

- Only the gamepad the player is using rumbles. With a keyboard, on a pad without motors or in a
  browser that cannot (Firefox), nothing happens, and the game need not check. So never tell
  something by a rumble alone: it goes with what is seen and heard.
- While one lasts, a weaker one changes nothing, and one as strong or stronger takes its place: a
  big hit is never cut short by a small one.
- Both motors turn together. How it feels differs from pad to pad (a Steam Deck's is light):
  tune it in hand. Under 3 updates, most pads barely start.
- It stops when the game is paused, stopped or started again. `lucarne.step()` lists the
  rumbles instead of giving them ([Testing](testing.md)).
- Changing the game, it works in scripts and `create()`, not in `draw()` or `ui()`.
