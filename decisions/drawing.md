# Drawing

Decided and built 2026-12-14. What was settled while building, without the user, says so: it
is reversible.

- **WebGL2 draws the game's screen.** The editor's own canvases (the board, the World page,
  thumbnails, the pictures of actors) stay on a 2D canvas and show the art as saved. A game
  never touches WebGL: it gets building blocks. Without WebGL2 the game says so; there is no
  2D fallback (two painters forever).
  **Why:** a game cannot write a per-pixel effect on a 2D canvas (reading the screen back at
  display resolution every frame), so effects are the engine's to make possible.
  **Rejected:** Canvas 2D for the game; WebGPU for now (late 2025: missing on Linux, Firefox
  on Android, older Android GPUs, iOS and macOS before 26; revisit if GPU compute becomes a
  need, GLSL translates to WGSL); raw `gl` for games (game code has no DOM, tests run without
  a GPU, and every game would be tied to WebGL).
  **Open:** parity with the 2D canvas (0 differing pixels), shaders and online play were
  checked in Chromium only. Safari's WebGL2 is ANGLE on Metal too, but how it rasterizes
  half-pixel quads (turned sprites at odd scales) is unchecked: run the same comparison there
  (a page importing the engine's modules, painting one picture with both painters, diffing).

- **Drawing stays recorded, then painted.** `draw()` and `ui()` record calls once per update
  and viewer, as before the pipeline; painting is what changed. The host paints from the
  picture, as a guest does, so both run the same code on the same data.

- **The pipeline is code: `render.ts`.** A function of the frame, run for every displayed
  frame on every machine. The engine's is `lucarne/render.ts`, short and readable; a game
  copies it to `render.ts` in its folder and owns it. It sees only the frame, never the world:
  there `random()`, the world and `screen.set` throw (a phase of its own in `runtime/phase.ts`).
  - `frame`: `screen`, `width`, `height`, `scale`, `camera`, `time`, `values`, `ground`,
    `layers` (each with its tiles and things), `ui`.
  - `frame.target(width, height, density)`: a texture, its area in game pixels, `density` of
    its pixels per game pixel.
  - `target.draw(things, { offset, blend, keep })`: things land in a target, each through its
    own shader. `blend`: normal, add, multiply. `keep`: opaque or see-through pixels only (an
    alpha test; the engine's pipeline does not use it).
  - `target.pass(shader, inputs)`: one shader over a whole target, other targets as inputs.
  - `target.clear(color)`.

  Targets are made in each frame; the engine reuses their memory, so `render.ts` keeps no
  state. Order is the pipeline's: the engine gives each layer's visible things unsorted, and
  `lucarne/render.ts` sorts them by y, then creation order, in one line.
  **Why:** Unity's lesson both ways. A built-in renderer is a black box bent by flags; two
  official pipelines made shaders that work in one and not the other. Here there is one
  pipeline, written with the same blocks a game gets, and shaders never depend on it.

- **A shader runs once per pixel of the target it draws into.** That is the whole of game
  pixels and display pixels: a target of density 1 has game pixels, of `frame.scale` display
  pixels, of 2 half the display's. The engine's pipeline draws into the screen, so display
  pixels. A game-pixel target of the world is one pixel larger, starts at the camera's whole
  pixel and is placed shifted by its fraction: those lines stay visible in `render.ts`, never
  a building block. What is drawn into a game-pixel target sits on whole game pixels: actors
  in it lose their smooth motion, the price written where it is chosen.
  **Rejected:** a mode (in the shader file or at the call); detecting what a shader reads;
  sprites computed by a shader; everything in game pixels (actors keep moving smoothly between
  game pixels, always).

- **`draw()` decides how a thing looks; `render.ts` where it goes and how targets combine.** A
  thing has one shader, its call's or the base one; `render.ts` never puts one on a thing, it
  only passes over whole targets. A shader goes wherever a color goes: `screen.rect`,
  `screen.sprite`, `screen.text`, `screen.panel`; a color is the base fill shader with that
  color. `shader('smoke').with({ density: 0.4 })`: by name, immutable like `sprite().at()`,
  typed. The quad is always the call's: `screen.sprite` draws the frame; an outline beyond it is
  a `screen.rect` with the sprite as an input. A panel's `at` is measured on the box drawn.
  A color is `'#rrggbb'`, `'#rrggbbaa'` (or their short forms) or `'rgba(r, g, b, a)'`, checked
  at the call: WebGL reads no CSS, and the user's games use these two forms only (decided
  while building; `'red'` and `hsl()` throw).
  **Rejected:** a layer's shader set by the game (`screen.layer`: that is `render.ts`'s);
  reading what is drawn below (`below()`: draw it into a target and pass it, its cost
  visible); `render.ts` drawing things through its own shader (`drawArt`), and any second
  verb: two shaders for one thing.
  Decided while building (shaders on calls), reversible: `screen.clear` takes a shader
  too (a color does); on a text, the shader runs per character, `at` and `picture(at)` the
  glyph's; a panel is one quad, its frame stretched in the prelude's `picture(at)`, and a box
  smaller than its frame keeps its edges inside it on both painters; a value is checked at
  `.with()`, at the game's line; online, numbers travel with six significant digits. The
  editor's 2D canvas draws a call with a game's shader without it: the art as saved, a glyph
  untinted, a rectangle not at all.

- **A shader is a file**, `shaders/<name>.glsl`, GLSL ES 3.00, with one function,
  `vec4 draw(vec2 at)`. The engine puts a readable prelude in front
  (`lucarne/shaders/lucarne.glsl`); errors name the line of the game's file. Uniforms are its
  values, their defaults in the header (`uniform float density = 0.5;`, desktop GLSL's
  syntax): `float`/`int` a number, `bool` a boolean, `vec2` `{ x, y }`, `vec3`/`vec4` a
  `'#rrggbb'` color, `sampler2D` a sprite (or, in `render.ts`, a target). They are typed in
  `lucarne.d.ts`; a shader that does not compile blocks Play, as a type error does.
  - Every shader gets `at`, `size` and `time`; palette blocks are there to call, never
    applied: `paletteSize`, `palette(i)`, `nearest(c)` (the closest palette color in Oklab,
    opacity counting too), `shadowOf(c)` (the shadow of `nearest(c)`); without a palette both
    give `c`. Colors are straight alpha; the prelude does the conversion blending needs.
    (The signatures were decided while building: functions over a texture, so a palette
    of any size needs no array bound.)
  - Checked in two places (decided while building): `server/shaders.mjs` reads a file
    (its values, defaults, `draw`, one value per line) for the types and on every build, with
    the type errors; the editor compiles every shader with WebGL2 before Play, there being no
    GLSL compiler in Node worth its weight. Both list errors as tsc does, so Play,
    `lucarne.typeErrors()` and the Code page show them alike. A web build is checked by its
    reading only; a compile error there stops the game at its start.
  - `at` is in game pixels from the quad's top left, y down, at the center of the pixel
    computed (`floor(at)` is the pixel); with fractions on a display target. A sprite as an
    input is read in its frame's pixels, from its top left, mirrored if it is. A target's
    (0, 0) is its top left; where it lands is `draw`'s offset.
  - `time` is the game's, in seconds, one clock for every shader, moving between updates. A frozen
    actor's shader keeps running (a shader is no script); a game that stops one passes a value.

  - An input's sampler is a uniform of its own, `lucarne_input<k>`; the prelude's `Input` holds
    its number, and one function reads the sampler of that number (`readInputs` in
    `runtime/gpu/glsl.ts`). A sampler in a struct given to a function is right GLSL, but Chrome
    on a real Android phone (2026-12-25) lost the parameter and refused every shader with an
    input; no desktop browser shows it. A game's shader is written as before.

  **Rejected:** complete programs (`main`, `in`, `out`); vertex shaders and several outputs
  (only rectangles are drawn; either can come later without breaking a shader); a clock per
  actor (complexity, and one more thing online).

- **Base files are readable and copyable**: `lucarne/render.ts` and `lucarne/shaders/` (the
  sprite, fill and text shaders). A game's file of the same name, in its folder, replaces the
  engine's and is game code from then on, without the engine's fixes. If what the engine
  feeds one changes, an old copy fails loudly (a type error, a compile error), never draws
  wrong; each release says what changed in them. This is the one exception to "no defaults
  meant to be overridden".
  **Why:** nothing about drawing is hidden; whoever wants to change it reads it, then owns it.

- **Values for `render.ts`**: `screen.set({ night: 0.4 })` labels what is being drawn: in an
  actor's `draw()`, that thing (`thing.values`: a sort key, a depth); in the game service's
  `draw()` or `ui()`, the frame (`frame.values`). `render.ts` declares them with defaults,
  `export const values = { night: number(0) }`, typed in `lucarne.d.ts`; only a game that owns
  `render.ts` has any. Recorded each update like drawing: not set, the default; per viewer;
  the last update's value, never interpolated (smooth motion is `time` in the shader).
  Decided while building (values), reversible: a value is a `number()`, `string()`,
  `flag()` or `oneOf()` (what a pipeline compares, sorts or gives a shader), checked when render.ts is
  imported and at each `screen.set`; `frame.values` is the game service's `draw()` then its
  `ui()`, and a placed sprite and a layer's tiles hold the defaults; online a value travels
  exactly, not with a shader's six digits, since things may be sorted by it; `lucarne.d.ts`
  types the values with TypeScript reading render.ts's `values` itself (no parsing of our own),
  and without them names why in the type a misplaced `screen.set` is checked against.

- **The engine draws the art as saved; shadows are the game's** (replacing the shadows the
  engine drew from the palette, and the shade ink). A see-through pixel is drawn see-through
  everywhere: the board (under the checkerboard), the World page, the game.
  - A palette color's shadow stays as art data: any color of the palette, see-through ones
    too, either way round; picked in the color dialog, used by the pencil's Darker and Lighter
    and by `shadowOf()`. A new color's guessed shadow looks only among colors of its opacity.
  - No shade ink: a see-through palette color does it. Art keeps its black-at-half pixels; the
    editor adds `#00000080` once to a palette that lacks it while the art uses it. The swatches
    show each shadow as a band along their bottom.
  - A game wanting palette shadows writes them in its `render.ts` (`keep` and `shadowOf()`);
    the guide shows how, the engine ships nothing.

  **Why:** every game wants shadows differently, and drawing them in the engine forced a
  second verb on the pipeline.
  **Rejected:** shadows falling on the ground and never on actors, as an engine rule.

- **Online**: the wire does not change. A call may carry a shader, its name and values, and
  `screen.set` is a call, so both travel and diff as calls do. `render.ts` and the shaders run
  on each machine from its own copy; the version a guest must match includes `shaders/`. An
  actor is sent again when its calls change: a value changing every update resends it every
  update, so the guide's pattern is to pass when an effect started (`since: this.hitAt`) and
  let the shader count from `time`. A heavy pipeline only slows its own machine.
  **Measured** once shaders went online (the `online-test` skill, two headless Chromes, 50
  actors on one screen, host to one guest, 60 updates a second):

  | 50 actors | bytes per update | kB/s |
  | --- | --- | --- |
  | still sprites | 114 | 6.8 |
  | animated sprites (a frame every 120 ms) | 368 | 22 |
  | still, a shader `since` (each flashes every 2 s) | 144 | 8.6 |
  | still, a shader value changing every update | 3,631 | 218 |
  | moving every update | 1,442 | 87 |
  | moving, a shader `since` | 1,470 | 88 |

  An actor sent again costs about 37 bytes with a plain sprite, 70 with a shader and one
  value (its name and the number, six digits). With the guide's pattern a shader costs about
  what the same still sprite does, and nothing more on a moving actor; a value changing every
  update costs ten times the animated sprites and two and a half times actors moving every
  update. Nothing in the wire changes for it: the pattern is the guide's to teach.

- **The names in `frame`** (decided with the user while building): each layer gives one `things`
  list, actors and placed sprites together, since the order a pipeline sorts them in needs them
  together. A thing shows `x`, `y`, `order`, `layer` and `values`, nothing more: not its
  class nor whether it is an actor. `render.ts` tells things apart only by what `draw()` says
  through values, so a pipeline never depends on the game's actor names.
  **Rejected:** `layer.actors` and `layer.sprites` apart; `thing.actor` (its class name).
  Decided while building (a game's pipeline), reversible: `target.pass` takes a shader by name
  or a `shader(…).with(…)`, the way a game-pixel world is placed by the camera's fraction (a pass's
  values; a sampler2D there is a target given in the inputs, never a sprite); the `render`
  phase refuses `random()`, `find`, `byId`, `actorsIn`, `use`, `map`, `mapAt`, `tileAt`, drawing
  with `screen` and every change to the game, and an error in a game's `render.ts` is blamed on
  it; `render.ts` is checked by the rules (it exports `render`) and `tsc`; a game's
  `shaders/sprite.glsl` (fill, text) replaces the engine's whether or not the game owns its
  pipeline, and must keep each value the engine's declares, with its type (else an error
  blocks Play).
- **The Code page shows how the game draws** (decided with the user): the pipeline, the base
  shaders and the game's own shaders are in its tree of files, where the game's copies are in
  its folder: `render.ts`, and `shaders/` (a tree since 2026-12-22, a Render tab before). A game
  always draws through a pipeline and the base shaders, so they are always listed, marked base
  or custom, in the same place either way:
  the base one opens read only, to be read before deciding anything, **Modify** copies
  it into the game, **Revert**, in the same place, deletes the copy. A game's own shaders only exist
  once made: New File in `shaders/` makes one that draws the art as it is. So nothing about drawing needs a file
  made outside the editor, and no name typed there replaces anything unseen.
  **Rejected:** showing them only once the game has a shader (nothing said how to get one); the
  pipeline as one more file to create, like a shader (it is already there, the engine's);
  a new shader named `fill` starting as a copy of the engine's (a rule nothing showed); a page
  of its own next to Pixels and World (for one file most games never change); tabs over the
  files, one per folder (one group in sight at a time, and code is read across them).
