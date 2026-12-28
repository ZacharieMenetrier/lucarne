# Rendering

How what a game draws reaches the screen. A game draws with `screen` in its `draw()` and
`ui()` ([Drawing](drawing.md), [Services](services.md#text-and-ui)); this page is what happens
after.

## From drawing to the screen

`draw()` and `ui()` run once per update and player, and what they draw is kept: the
player's **picture** of that update. Every displayed frame then renders the last picture,
between the last two updates (an actor between where it was and where it is, the camera
too), so motion stays smooth on any display, and a guest online renders the pictures the
host sends the same way ([Players](players.md)).

The screen is drawn with **WebGL2**, which every current browser has. In a browser without
it, the game says so and does not start; there is no other way to show it.

## The pipeline

Each frame goes through a **pipeline**: a function that says where everything goes. The
engine's is `lucarne/render.ts` in a game folder (`runtime/render.ts` in the engine), in full:

```ts
export function render(frame: Frame) {
  const screen = frame.screen
  screen.draw(frame.ground)
  for (const layer of frame.layers) {
    screen.draw(layer.tiles)
    // The lower one in front; at the same y, the one made first behind.
    screen.draw(layer.things.sort((a, b) => a.y - b.y || a.order - b.order))
  }
  screen.draw(frame.ui)
}
```

- `frame.ground` is what the game service's `draw()` drew, `frame.ui` its `ui()`, and each
  layer of the game ([Maps](maps.md#layers)) has its `tiles` and its `things`: the actors
  near the camera and the sprites the maps place on it, in no order. A thing has `x` and `y`
  (where it is in the world, between its last two places), `order` (when it was made; a
  placed sprite goes behind an actor at the same y) and `layer` (its place from the bottom).
  That is all a pipeline knows of it, with the values its `draw()` gave it when the game owns
  its pipeline ([Values](#values)): how a thing looks is its `draw()`'s.
- `frame.screen` is what the player sees: `frame.width` × `frame.height` game pixels, each a
  square of `frame.scale` display pixels. `frame.camera` and `frame.time` (the game's clock,
  in seconds) are the frame's, between the last two updates.
- Every drawing call is drawn through its **shader**: the one the game gave it
  ([Drawing](drawing.md#shaders)), else the engine's for it, a sprite's pixels (`sprite`), a
  rectangle's color (`fill`), a text's characters in its color (`text`). The engine's are in
  `runtime/shaders/`; they draw the art exactly as saved, see-through pixels see-through, on
  the display's own pixels ([Drawing](drawing.md#sprites)). Things drawn through one shader
  go to the GPU together, whatever their values; a shader given a sprite as a value is drawn
  call by call.

A game that wants another pipeline owns it: [Owning the pipeline](#owning-the-pipeline).

## Shaders

A shader says the color of each pixel of what it draws. A game writes its own in
`shaders/<name>.glsl` (a [name](folder.md) like any other: `shaders/smoke.glsl` is `smoke`), in
folders if you like: `shaders/water/foam.glsl` is `foam`, so a name is used once in all of them. The
engine's are in `lucarne/shaders/`, to read. A game's shaders are checked, typed and loaded
wherever the game runs, its web build and online too; drawing calls take them by name,
`shader('smoke')`, where they take a color ([Drawing](drawing.md#shaders)), and passes take
them over whole targets ([Owning the pipeline](#owning-the-pipeline)).

A game's file named like one of the engine's (`shaders/sprite.glsl`, `fill`, `text`) replaces
it everywhere: every sprite, rectangle or text drawn without a shader of its own goes through
the game's. Copy the engine's from `lucarne/shaders/` to start (**Modify** on the
Code page does); it must keep each value the
engine gives it (`uniform vec4 color;` for `fill` and `text`), with its type, or it is a
mistake that blocks Play. From then on it is the game's, without the engine's later fixes.

```glsl
// Smoke: the palette's colors in bands, each darkened by its shadow.
uniform float density = 0.5;
uniform vec4 tint = vec4(0.8, 0.8, 0.9, 1.0);

vec4 draw(vec2 at) {
  vec4 c = palette(int(at.x) % max(paletteSize, 1));
  return mix(shadowOf(c), tint, density);
}
```

A shader is GLSL ES 3.00 with one function, `vec4 draw(vec2 at)`: no `#version`, no `main`,
no `in` or `out`. The engine puts its prelude in front (`lucarne/shaders/lucarne.glsl`) and
runs `draw` once for every pixel of what is drawn. It returns that pixel's color with its
opacity as is (straight, not multiplied by it): the engine does what blending needs.

- `at` is where the pixel is, in game pixels from the top left of what is drawn, y down, at
  the pixel's center: `floor(at)` is the pixel. On the screen, each game pixel is several
  display pixels, so `at` has fractions in between. What is drawn is the call's: a sprite's
  frame (mirrored when it is), a panel's box, a rectangle, each character of a text.
- `size` is the size of what is drawn, in game pixels.
- `time` is the game's clock, in seconds, moving between updates: one clock for every shader.
- `picture(at)` is the art drawn there (a sprite's frame, a tile, a glyph, a panel stretched
  as it is drawn), transparent outside it and for a rectangle.
- `picture(name, at)` reads an input, a `sampler2D` value given a sprite: its frame, in its
  pixels from its top left, mirrored when the sprite is; transparent outside it or when none
  was given.

**Values** are the shader's uniforms, one per line, each with its default after `=`; without
one it is zero (`false`, transparent black). A shader has 16 numbers of values, a `vec3` or
`vec4` taking a group of 4 of its own. In the game's code, `lucarne.d.ts` names each shader
with its values (the type `Shaders`):

| In the shader | Default | In the game's code |
| --- | --- | --- |
| `float`, `int` | `= 0.5`, `= 3` | a number |
| `bool` | `= true` | a boolean |
| `vec2` | `= vec2(1.0, 0.0)` | `{ x, y }` |
| `vec3`, `vec4` | `= vec4(1.0, 0.5, 0.0, 1.0)` | a color, `'#rrggbb'` |
| `sampler2D` | none | a sprite (an input, read with `picture(input, at)`) |

A value given in code is checked where it is given (`shader('smoke').with({ density: 'x' })`
throws at that line, naming the value and what it takes); the others keep their defaults.

**The palette** (`palette.json`) is there to call; the engine applies it to nothing:

- `paletteSize`: how many colors it has; `palette(i)`: its color `i`, from 0.
- `nearest(c)`: its color closest to `c`, as the eye sees colors, opacity counting too.
- `shadowOf(c)`: the shadow of `nearest(c)`, the one picked in the color dialog, else guessed
  ([Drawing](drawing.md#shadows)). A see-through color has one too.

Without a palette, `nearest(c)` and `shadowOf(c)` give `c`. Names starting with `lucarne_` are
the engine's.

A mistake blocks Play as a type error does, with the line of the game's file
([Checking the code](folder.md#checking-the-code)): `lucarne dev` reads each shader as it
changes, and the browser compiles them before the game starts. The version guests must have
to play online includes the shaders ([Players](players.md)). Online, a call with a shader
travels as its name and the values given (a sprite by name); the guest draws it through its
own copy of the shader.

On the editor's own canvases (the actors' previews and gizmos on the World page) a call with a game's
shader is drawn without it: its sprite as saved, a text's characters as the font has them, a
rectangle not at all.

## Owning the pipeline

A game that copies `lucarne/render.ts` to `render.ts`, at the top of its folder, draws with its
copy instead of the engine's. It is the game's code from then on: checked by the rules and
`tsc` like the rest ([Checking the code](folder.md#checking-the-code)), built into `game.js`, run
on every machine for every displayed frame, guests included, from the same pictures. On the
Code page, **Modify** over the base one makes the copy. It no
longer follows the engine's changes; when what the engine gives it changes, an old copy fails
as a type error, never draws wrong. Delete it to go back to the engine's.

```ts
import type { Frame } from 'lucarne'

export function render(frame: Frame) {
  // ...
}
```

`render.ts` sees the frame, never the world: it only says where what `draw()` and `ui()` drew
goes. `random()`, `find()`, `use()`, `tileAt()` and the rest of the world, drawing with
`screen`, and changing the game throw there ([What may run where](scripts.md#what-may-run-where)):
what it did would differ from one machine, or one display, to another. What it needs to
know, `draw()` tells it with [values](#values), or a shader's value carries.

### The building blocks

| | |
| --- | --- |
| `frame.screen` | the target the player sees |
| `frame.target(width, height, density)` | a texture for this frame: `width` × `height` game pixels, `density` of its pixels per game pixel, transparent |
| `target.draw(things, { offset, blend, keep })` | things land in it, in the order given, each through its own shader |
| `target.pass(shader, inputs)` | one shader over the whole target, other targets as its inputs |
| `target.clear(color)` | fills it |

- **Targets** are made in each frame and start it transparent; the engine reuses their memory,
  so a pipeline keeps nothing from one frame to the next. A shader runs once per pixel of the
  target it draws into: of `frame.scale` (the screen's) the display's pixels, of 1 game pixels,
  of 2 half the display's.
- **`draw`** places what the world holds through the camera, the UI on the target itself;
  `offset` moves everything, in game pixels. A thing keeps its own shader: `render.ts` never
  gives one to a thing.
- **`blend`**: `'normal'` (over what is there), `'add'`, `'multiply'`. **`keep`**: `'opaque'`
  or `'see-through'` keeps those pixels only of what is drawn (`'all'` by default).
- **Sorting** is the pipeline's: a layer's things come in no order, and the engine's sorts them
  by `y`, then `order`, in one line. Sort them otherwise, draw a layer's things apart, leave a
  layer out: it is the game's.
- **A pass** runs its shader once per pixel of the whole target. Its inputs are its
  `uniform sampler2D` values, each given a target by name, read with `picture(name, at)` in
  that target's game pixels; a pass cannot read the target it draws into. Its other values are
  its defaults, or given: `pass(shader('present').with({ shift }), { world })`.

### Values

A pipeline knows a thing only by where it is. What else it needs (a depth to sort by, which
things glow, how dark the night is) the game's code says where it draws, with `screen.set`,
and `render.ts` reads. `render.ts` declares its values, each with its default, as an actor's
header does: a `number()`, `string()`, `flag()` or `oneOf()`.

```ts
// render.ts
import { flag, number, shader, type Frame } from 'lucarne'

export const values = { night: number(0), glow: flag(false) }

export function render(frame: Frame) {
  const glowing = frame.target(frame.width, frame.height, frame.scale)
  frame.screen.draw(frame.ground)
  for (const layer of frame.layers) {
    const things = layer.things.sort((a, b) => a.y - b.y || a.order - b.order)
    frame.screen.draw(layer.tiles)
    frame.screen.draw(things)
    glowing.draw(things.filter((t) => t.values.glow), { blend: 'add' })
  }
  frame.screen.pass(shader('dusk').with({ night: frame.values.night }), { glowing })
  frame.screen.draw(frame.ui)
}
```

```glsl
// shaders/dusk.glsl: a night blue over the screen (a pass blends over what is there), none
// where something glows.
uniform sampler2D glowing;
uniform float night;

vec4 draw(vec2 at) {
  return vec4(0.0, 0.0, 0.1, night * (1.0 - picture(glowing, at).a));
}
```

```ts
draw() {                                 // actors/lamp.ts: this thing
  screen.set({ glow: this.lit })
  screen.sprite(sprite('lamp'))
}
draw() {                                 // services/game.ts: the whole frame
  screen.set({ night: this.dusk })
}
```

- In an actor's `draw()`, `screen.set` labels that actor: `thing.values`. In the game
  service's `draw()` or `ui()`, it labels the frame: `frame.values` (its `draw()`, then its
  `ui()`). Anywhere else it throws, in `render.ts` too.
- A value not set in an update is its default; the last set wins. Values are per player, as
  everything drawn is, and the last update's: never between two updates (what moves smoothly
  is `time` in a shader). A sprite the maps place and a layer's tiles hold the defaults.
- `lucarne.d.ts` types them from `render.ts` itself: `screen.set({ nigth: 1 })` is a type
  error. A game without its own `render.ts` has no values, and `screen.set` is a type error
  saying so.
- Online, `screen.set` travels as a drawing call does: a value changing every update sends its
  actor again every update ([Players](players.md)).

### Game pixels and the camera

A target of density 1 has the game's own pixels: a shader on it works on whole game pixels.
The world in such a target starts at the camera's whole pixel, one pixel larger than the
screen, and is placed on the screen shifted by the camera's fraction, so the view still
scrolls smoothly:

```ts
import { shader, type Frame } from 'lucarne'

export function render(frame: Frame) {
  const fx = frame.camera.x - Math.floor(frame.camera.x)
  const fy = frame.camera.y - Math.floor(frame.camera.y)
  const world = frame.target(frame.width + 1, frame.height + 1, 1)
  world.draw(frame.ground, { offset: { x: fx, y: fy } })
  for (const layer of frame.layers) {
    world.draw(layer.tiles, { offset: { x: fx, y: fy } })
    world.draw(layer.things.sort((a, b) => a.y - b.y || a.order - b.order), { offset: { x: fx, y: fy } })
  }
  frame.screen.pass(shader('present').with({ shift: { x: fx, y: fy } }), { world })
  frame.screen.draw(frame.ui)
}
```

```glsl
// shaders/present.glsl: the world of game pixels on the screen, shifted by the camera's fraction.
uniform sampler2D world;
uniform vec2 shift;

vec4 draw(vec2 at) {
  return picture(world, at + shift);
}
```

What is drawn into a game-pixel target sits on whole game pixels: actors in it lose their
smooth motion between them. That is the price of a game-pixel effect, paid where it is chosen.

### Example: palette shadows

The engine draws see-through pixels as saved. A game that wants them to darken what is under
them into its palette's shadows ([Drawing](drawing.md#shadows)) keeps them apart, then passes:

```ts
import type { Frame } from 'lucarne'

export function render(frame: Frame) {
  const scene = frame.target(frame.width, frame.height, frame.scale)
  const shade = frame.target(frame.width, frame.height, frame.scale)
  scene.draw(frame.ground)
  for (const layer of frame.layers) {
    const things = layer.things.sort((a, b) => a.y - b.y || a.order - b.order)
    // The opaque pixels make the scene; the see-through ones say where shadows fall.
    for (const t of [layer.tiles, things]) {
      scene.draw(t, { keep: 'opaque' })
      shade.draw(t, { keep: 'see-through' })
    }
  }
  frame.screen.pass('shadows', { scene, shade })
  frame.screen.draw(frame.ui)
}
```

```glsl
// shaders/shadows.glsl: the scene, its palette's shadow wherever a see-through pixel was drawn.
uniform sampler2D scene;
uniform sampler2D shade;

vec4 draw(vec2 at) {
  vec4 c = picture(scene, at);
  return picture(shade, at).a > 0.0 ? shadowOf(c) : c;
}
```

Here a shadow darkens whatever ends up under it, an actor walking over it too; a pass per
layer, into targets of their own, keeps shadows on what is below them. Each game decides.
