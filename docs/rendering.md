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
engine's is `runtime/render.ts`, in full:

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
  (where it is in the world, between its last two places) and `order` (when it was made; a
  placed sprite goes behind an actor at the same y).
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

The pipeline is the engine's: a game does not change it.

## Shaders

A shader says the color of each pixel of what it draws. A game writes its own in
`shaders/<name>.glsl` (a [name](folder.md) like any other: `shaders/smoke.glsl` is `smoke`); the
engine's are in `lucarne/shaders/`, to read. A game's shaders are checked, typed and loaded
wherever the game runs, its web build and online too; drawing calls take them by name,
`shader('smoke')`, where they take a color ([Drawing](drawing.md#shaders)). A game's file
named like one of the engine's (`sprite`, `fill`, `text`) does not replace it.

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

On the editor's own canvases (the pictures of actors on the World page) a call with a game's
shader is drawn without it: its sprite as saved, a text's characters as the font has them, a
rectangle not at all.
