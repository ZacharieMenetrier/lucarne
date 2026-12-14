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
- Every drawing call is drawn through its **shader**: a sprite's pixels (`sprite`), a
  rectangle's color (`fill`), a text's characters in its color (`text`). They are the
  engine's, in `runtime/shaders/`; the art is drawn exactly as saved, see-through pixels
  see-through, on the display's own pixels ([Drawing](drawing.md#sprites)).

The pipeline and the shaders are the engine's: a game does not change them.
