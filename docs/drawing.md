# Drawing

## Sprites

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
- What plays over time is an animation (see [Animation](#animation)): a coin that spins keeps one in a
  field. A sprite drawn by itself shows its frame, always.
- `s.box(tag)` and `s.point(name)` read what is drawn on its frame, placed and mirrored as
  the picture is (see [Boxes and tags](boxes.md#boxes-and-tags), [Points](#points)).

`screen.panel` draws a sprite's frame at any size by stretching its middle row and middle
column: a window frame drawn once fits any text.

Positions are in game pixels and may have decimals. Actors are drawn on the display's own
pixels: a whole number puts them on the game's pixel grid, a fraction places them between
its pixels, so a hero running at 1.5 pixels per update moves smoothly instead of stepping
2, 1, 2, 1. The art is never resampled: a sprite's pixels stay whole squares. How a frame
reaches the screen is [Rendering](rendering.md).

Colors (`screen.clear`, `screen.rect`, `screen.text`) are written `'#rrggbb'`, `'#rrggbbaa'`
(see-through, `aa` its opacity), their short forms `'#rgb'` and `'#rgba'`, or
`'rgba(r, g, b, a)'` (`r`, `g`, `b` from 0 to 255, `a` from 0 to 1: a fade computed in code).
Anything else (`'red'`, `'hsl(…)'`) throws at the line that draws it.

## Shaders

A **shader** goes wherever a color goes: it says the color of each pixel of what is drawn
([Rendering](rendering.md#shaders) says how to write one, `shaders/<name>.glsl`). `shader(name)`
is one by name, its values as its file sets them; `.with({ … })` gives the same shader with
other values, typed by its file, and never changes the one it was called on (as `sprite().at()`).

```ts
// actors/hero.ts: white for a moment when hit (shaders/flash.glsl, below)
draw() {
  screen.sprite(this.body.sprite, shader('flash').with({ since: this.hitAt }))
}

// services/game.ts: a cloud of smoke over the ground (shaders/smoke.glsl)
draw() {
  screen.rect(40, 60, 32, 16, shader('smoke').with({ density: 0.4 }))
}
```

```glsl
// shaders/flash.glsl: the art in white for a quarter of a second after `since`.
uniform float since = -1000.0;

vec4 draw(vec2 at) {
  vec4 c = picture(at);
  return time - since < 0.25 ? vec4(1.0, 1.0, 1.0, c.a) : c;
}
```

```ts
hit() {
  this.hitAt = time.ms / 1000   // the shader's `time` is in seconds
}
```

- `screen.rect(x, y, w, h, shader)` and `screen.clear(shader)` run it over the rectangle (or
  the screen): `picture(at)` is nothing there.
- `screen.sprite(s, shader)` runs it over the sprite's frame: `at` in the frame's pixels,
  mirrored when the sprite is, `picture(at)` its art.
- `screen.panel(s, x, y, w, h, shader)` runs it over the box drawn: `at` and `size` are the
  box's, `picture(at)` the panel as it is stretched.
- `screen.text(text, x, y, shader)` runs it over each character: `at` in that character's
  pixels, `picture(at)` its glyph (the font's ink as saved).

A value of type `sampler2D` takes a sprite, read in the shader with `picture(name, at)` in
that sprite's frame pixels: an outline around the hero is a `screen.rect` a pixel larger than
its frame, with the hero's sprite given. The game's `time`, the same for every shader, moves
between updates: an effect that plays over time is a value saying when it started (`since`),
never one the code changes at every update (online, that sends the actor again at each update:
[Players](players.md#online)). A frozen actor's shader keeps running; to stop one, give it a
value.

Before the game's code runs, the editor saves what is not saved yet and loads every sprite
and font of the game folder, so `sprite()` and `font()` work anywhere, even at the top of
a file (and in an actor's header).

## Animation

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

## Points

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

## Shadows

The engine draws the art exactly as saved: a see-through pixel (neither opaque nor empty) is
drawn see-through, on the board, on the World page and in the game. A shadow drawn on a
sprite or a tile is a see-through color of the palette, such as black at half opacity
(`#00000080`): it darkens what is under it, actors included, and two that overlap are darker
still. The engine casts no shadow of its own: a game that wants others draws them in its own
pipeline ([Rendering](rendering.md#example-palette-shadows)).

Each color of the palette has a **shadow**: another color of the palette, see-through ones
too, either way round (a see-through color may have an opaque shadow). It is art data: the
pencil's **Darker** and **Lighter** follow it ([Editor](editor.md)), and a game may use it to
draw its shadows (a shader's `shadowOf()`, see [Rendering](rendering.md#shaders)). A color's
dialog (the pencil above the palette, then the color) picks it, among the palette's colors,
the color itself to leave it as it is; a swatch's title names it. A new color starts with a
guess, kept until another is picked: of the palette's colors of the same opacity, the closest
to it made darker, by hue before lightness (in a ramp, the one just below). The shadows are saved in
`palette.json`, by color; a plain list of colors, as other tools write it, has them all
guessed.

A see-through color is written `#rrggbbaa` (`aa` its opacity) in the color's dialog and in
`palette.json`; its swatch shows it over the checkerboard. When a game's art uses
`#00000080` (half black, which older art has) and its palette lacks it, the editor adds it
to the palette once.

## Camera

`camera.x` and `camera.y` are the world position at the top left of the screen: (0, 0)
until the game moves the camera. Each player has their own (`player.camera`, see [Players](players.md#players));
`camera` is player 1's. `camera.follow(actor)` keeps an actor in the middle of the
screen; the camera moves at the end of each update, so it shows where the actor ended up.
Positions are rounded to display pixels once, relative to the camera, so a followed actor
stays perfectly still while the world scrolls behind it.

A game writes its own camera with two more pieces, and keeps what only the engine can do:
the timing, and staying inside the room.

```ts
camera.follow(hero, () => ({ x: hero.x + hero.facing * 24, y: hero.y - 8 }))   // looks ahead
camera.offset = { x: Math.round(Math.sin(time.ticks * 2.3) * shake), y: 0 }     // a shake
```

- `camera.follow(actor, look)` keeps the point `look` gives in the middle instead of the
  actor: a camera that looks ahead, eases toward the actor, or frames two players. `look` is
  called at the end of each update, after every script, so it sees where every actor ended up;
  it only reads (changing the game there throws). The camera still stays inside the actor's
  map and snaps with it to the next one.
- `camera.offset` moves the picture of the world after that, by whole or fractional pixels:
  a shake, a jolt. It is added after the camera stopped at the map's edges, so a room of one
  screen shakes too, showing a few pixels past its edge (the next map, or nothing). The UI
  does not move, and `camera.x` and `camera.y` stay where the camera looks. Set it from a
  script, every update the shake lasts, and back to `{ x: 0, y: 0 }`.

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
