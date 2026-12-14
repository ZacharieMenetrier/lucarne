# Handover: the WebGL2 drawing pipeline

A working document for the sessions that build `decisions/drawing.md`, one section each, in
order, straight on `main`. It is deleted when the last section is done. The decision file is
the contract (what and why); this file is the route (in which order, touching what, checked
how) and the log of what each session did.

## How every session works

1. **Read first, in full:** `decisions/drawing.md`, this whole file (the log at the end
   especially: what the sessions before you built and changed), `CLAUDE.md` and the CLAUDE.md
   of each folder you touch (`runtime/`, `editor/`, `server/`, `tests/`).
2. **Do your section only.** Find the first section whose status in the log is not `done`;
   that is yours. If its "Depends on" is not done, stop and tell the user.
3. **Never redesign.** What the decision file settles is settled. What it leaves open, or what
   turns out impossible as written, you ask the user, then record the answer in the decision
   file (it stays the contract) and in the log.
4. **Straight on `main`, always green.** Commit only when your section works as a whole: every
   commit on `main` must pass `npm test` and `npm run typecheck`, and play a game. A section may
   be several commits, each green. Never push; never bump the version.
5. **Never touch the user's game**: never start a server on 5173, never stop theirs, never edit
   a real game's sprites, palette or board. Test the editor with the `test-editor` preview
   config (a throwaway game on 5174, `editor/CLAUDE.md`), a web build with `web-build` (5175),
   online play with the `online-test` skill.
6. **Docs in the same change.** What a game or a person sees changes → its page of `docs/`
   and the documentation comments in `runtime/` (`npm run dts` when `runtime/index.ts`'s
   exports change). `tests/docs.test.mjs` checks every engine path the docs name: name only
   paths that exist.
7. **Before you finish:** `npm test`, `npm run typecheck`, `npm run bench` when a hot path
   moved; then fill your block of the log (what you built, where, what you decided with the
   user, what surprised you, what the next section must know), set its status to `done`, and
   commit the log with your work.

Commit messages end with the attribution line the session's instructions give.

## The big picture

**Today.** `draw()` and `ui()` run once per update and viewer and *record* calls
(`runtime/screen.ts`: `clear`, `rect`, `sprite`, `panel`, `text`), kept as one picture per
viewer (`runtime/pictures.ts`). Every displayed frame *paints* the last two pictures,
interpolated (`paintPicture`): the ground, then each layer's tiles (`drawMaps`) and its actors
and placed sprites sorted by y, then the UI, on a 2D canvas at display pixels. Shadows are a
pass per layer (`endLayer`, `runtime/shade.ts`). Online, the host sends each guest its picture
as text, diffed (`runtime/net/wire.ts`); the guest paints it from its own copy of the files,
and so does the host for itself.

**After.** Recording does not change. Painting becomes `render.ts`, a plain function of the
frame, written with five building blocks over WebGL2, run on every machine from the picture
only. The engine's own is `runtime/render.ts` (written into each game as `lucarne/render.ts`,
readable); a game that copies it to `render.ts` owns its pipeline. Shaders are game files,
`shaders/<name>.glsl`, a `draw(at)` function each; a shader goes wherever a color goes, and
runs once per pixel of the target it draws into. The engine draws art exactly as saved:
shadows become the game's.

**Words.**
- *thing*: what a layer holds besides its tiles: an actor's recorded calls, or a sprite a map
  placed. It has one shader per call (its call's, or the base one).
- *target*: a texture `render.ts` draws into; *density*: its pixels per game pixel (1 game
  pixels, `frame.scale` display pixels). The screen is a target.
- *pass*: one shader over a whole target.
- *base files*: `lucarne/render.ts` and `lucarne/shaders/*.glsl` (sprite, fill, text), which a
  game's file of the same name replaces.

**Invariants every section keeps** (`runtime/CLAUDE.md`):
- Same seed, same game: drawing never changes the game, however often it runs. `render.ts`
  is a phase of its own where `random()`, the world and `screen.set` throw.
- Everything drawn goes through `screen` by name; online travels as text, by names.
- Game code has no DOM: no WebGL type ever reaches `lucarne.d.ts`.
- Each runtime module's state is reset in `runtime/engine.ts`.
- 150 maps and 15,000 actors stay within `npm run bench`'s budgets.
- The editor's own canvases (board, World page, thumbnails, pictures of actors through
  `drawActorOn`) stay on the 2D canvas and show art as saved, ignoring shaders.

## Sections

### 1. Shadows out, shade ink removed (2D canvas)

**Goal.** Simplify before building: the engine stops drawing shadows; see-through pixels are
drawn as saved everywhere; the shade ink disappears; palette shadows stay as art data and
become general.

**Runtime.**
- `runtime/screen.ts`: remove the shadow machinery (`shadows`, `onGround`, `shaded`, the
  `painted` list and `note`, `layersOf` and its canvases, `endLayer`'s pass, `stopShadows`).
  `paint` and `fill` draw directly. Keep `beginLayer`/`beginLayerActors`/`endLayer` only if
  something still needs them; otherwise remove them and their calls in `runtime/pictures.ts`.
- `runtime/shade.ts`: remove the split, the darker copies, `darkOf`, `darkCss`, `setShade`,
  `gameHasShade`, `SHADE_ALPHA`. Keep `shadowsOf`, `darkerIn`, `oklab` as palette data, in a
  module whose name fits (for example `runtime/palette.ts`), and change them: every palette
  color, see-through (`#rrggbbaa`) included, may be any color's shadow and have one; a new
  color's guess looks only among colors of its own opacity. `runtime/engine.ts` no longer calls
  `setShade`; the palette and shadows still reach the runtime (section 5 needs them for
  `shadowOf()`), so keep `GameData`'s `palette` and `shadows`.

**Editor.**
- `editor/src/color.ts`: remove `SHADE` and `isShade`; `pixels/palettepanel.ts`: the shade
  swatch; `pixels/app.ts`: the S key and the shade look of the shading swatch.
- `pixels/editor.ts`: picking and importing keep a pixel's own color (the `isShade(c)` lines
  snap any see-through pixel to shade today). The pencil's Darker and Lighter work on
  see-through pixels too; only empty pixels stay.
- `pixels/view.ts`: the checkerboard goes over every see-through pixel; the board no longer
  shows shade in its color's shadow.
- The color dialog offers every palette color as a shadow; no shadow band on swatches.
- `editor/src/project.ts`: when a game's art uses `#00000080` and its palette lacks it, add it
  once, writing over what is on disk now (`docs/README.md`).

**Tests.** `tests/shade.test.ts` and `tests/palette.test.ts`: rewrite for the new rules
(see-through shadows, the guess by opacity, the migration); the board's tests in
`tests/core.test.ts` for picking and shading.

**Docs.** `docs/drawing.md` (Shadows: palette shadows as art data, see-through pixels drawn as
saved, no engine shadows yet: section 7 adds how a game writes them), `docs/editor.md` (the
shade rows of the controls table, the checkerboard, Darker/Lighter), `docs/maps.md` and
`docs/world.md` if they mention shade.

**Done when** a test game with see-through pixels plays them see-through, the editor has no
shade ink, and a palette with `#00000080` added keeps working with Darker/Lighter.

### 2. WebGL2 spike (thrown away)

**Goal.** Learn, before building, what the real painter needs. Nothing of it is committed but
its findings, written into the log.

**Prove or measure, in a scratch copy (the scratchpad or a stash, never `main`):**
- *Parity*: a picture painted by today's 2D painter and by a minimal WebGL2 painter (sprite
  quads with nearest sampling, rects, the same rounding as `px()` in `runtime/screen.ts`,
  mirroring and the four turns of `drawTurned`) match pixel for pixel, on
  `tests/example-game/` and on the fake large game (`scripts/fake-game.mjs`).
- *Speed*: frame time at 15,000 actors (`tests/bench/biggame.ts`): one draw call per quad,
  batched by texture, and with an atlas of all sheets. Which is needed?
- *How to compare images automatically*: there is no headless browser in the repo. Find the
  simplest dependable way (a dev page that paints both and diffs, driven through the Browser
  pane; or another) and recommend it for sections 3 onward.
- *Context loss* (`WEBGL_lose_context`): what rebuilding needs.
- *`lucarne.picture()`*: rendering at one display pixel per game pixel and reading it back.

**Done when** the log says: the batching strategy, the comparison method, the numbers, and any
risk for section 3.

### 3. The WebGL2 screen, with the engine's `render.ts`

**Goal.** The game's screen is drawn by WebGL2 through `runtime/render.ts`, pixel for pixel as
the 2D canvas drew it after section 1. Games see no change and no new API yet.

**Build (internal, `@internal` or not exported from `runtime/index.ts`):**
- A GPU layer under `runtime/` (one module or a small folder; every file starts with its
  comment): the WebGL2 context, textures made once per sheet (sprites, tilesets, fonts), the
  batching section 2 chose, context loss rebuilt silently, and a clear error when there is no
  WebGL2 (no 2D fallback for the game).
- The building blocks as `decisions/drawing.md` names them: `frame`, `target(w, h, density)`,
  `draw(things, { offset, blend, keep })`, `pass(shader, inputs)`, `clear(color)`. Implement
  `keep` now (an alpha test), even unused, so the API is whole.
- The base shaders as files: `runtime/shaders/lucarne.glsl` (the prelude: `at`, `size`,
  `time`, `picture()`, sampling a sprite or a target, y down, straight alpha in and the
  conversion for blending), `sprite.glsl`, `fill.glsl` (a color), `text.glsl` (a tinted
  glyph). Section 4 lets games add theirs; the format is already the final one.
- `runtime/render.ts`: the engine's pipeline, short and readable: the ground, each layer's
  tiles then its things sorted by y then creation order (one visible line), then the UI, into
  `frame.screen`. This is the file games will read and copy: write it for them.
- Building the frame from a picture (what `paintPicture` does today: interpolation, the
  camera, the visible things per layer, `drawMaps`), then calling `render`.
- `runtime/runner.ts` and `editor/src/play/play.ts` paint through it; `lucarne.picture()`
  renders at one display pixel per game pixel and reads back.
- The 2D painter stays for the editor (`drawActorOn`, the World page): keep it in
  `runtime/screen.ts` or move it, but the game never uses it.

**Tests.** Node tests use a recording backend (in `tests/browser.ts` or beside it) to check
what `render` did; parity with the 2D painter checked as section 2 recommends; `npm run bench`
with a budget for the frame.

**Docs.** `docs/drawing.md` and `docs/game.md` where they say "canvas"; `docs/testing.md` for
`picture()` if its meaning changes; a guide page `docs/rendering.md` (added to the topics of
`docs/README.md`) that explains the pipeline as it is now: the engine's `render.ts`, read but
not yet copyable.

**Done when** the example game and the fake large game look identical to section 1's, Play
and the web build run on WebGL2, the World page still shows actors, and the bench holds.

### 4. Shader files

**Goal.** Games can have `shaders/<name>.glsl`, checked and typed, loaded everywhere a game
runs. Nothing draws with them yet.

- `server/layout.mjs`: `SHADERS_DIR = 'shaders'` (and its ending, `glsl`), the engine's
  copies `lucarne/shaders/` (and, for section 7, `lucarne/render.ts`); never a path string
  elsewhere.
- `server/gametypes.mjs`: write `runtime/shaders/*.glsl` into `lucarne/shaders/`, and the
  game's shader names and uniforms into `lucarne.d.ts` (as it does for layers and tilesets):
  `float`/`int` → number, `bool` → boolean, `vec2` → `{ x, y }`, `vec3`/`vec4` → `'#rrggbb'`,
  `sampler2D` → a sprite.
- Parsing a shader: its uniforms and their defaults (`uniform float density = 0.5;`, stripped
  before compiling), `draw(vec2 at)` present. Compile errors block Play like a type error,
  with the line in the game's file (the prelude's lines subtracted); where the compiling
  happens (the editor's WebGL2, or a validator in the server) is this section's call.
- Loading: the editor reads `shaders/` with the server and without it (OPFS,
  `editor/CLAUDE.md`); `editor/src/play/gamedata.ts` puts them in `GameData` and in
  `gameVersion` (guests must have the same shaders); the web build (`server/export.mjs`,
  `editor/src/play/player.ts`) carries them.
- The palette blocks in the prelude: `palette`, `nearest()`, `shadowOf()` (from the palette
  shadows section 1 kept).

**Tests.** Parsing and types (`tests/types.test.mjs`, a new test for the parser), the version
changing with a shader, the web build containing `shaders/`.

**Docs.** `docs/folder.md` (the `shaders/` folder, `lucarne/shaders/`), `docs/rendering.md`
(the file format, `at`, coordinates, `time`, the palette blocks, straight alpha, the
type mapping).

### 5. Shaders wherever a color goes, online

**Goal.** `shader('smoke').with({ … })` in `draw()` and `ui()`, drawn by the pipeline, sent to
guests.

- `runtime/index.ts`: `shader()`, typed by name and values from section 4's types; immutable
  (`.with()` returns a new value), like `sprite().at()`.
- `screen.rect`, `screen.sprite`, `screen.text`, `screen.panel` take a shader where they take a
  color (and `screen.sprite` an optional one); a color is the base fill shader. A `Call`
  carries the shader's name and values. A sprite passed as a value travels by name.
- `time` in every shader is the game's, interpolated between updates; a shader on a sprite
  gets `at` in its frame's pixels; on a panel, the box drawn.
- `runtime/net/wire.ts`: calls with shaders encode as text like the others; nothing else in
  the wire changes.
- The editor's 2D painter draws such calls with their base look (no shader).

**Tests.** `tests/runtime.test.ts` (calls recorded), `tests/net.test.ts` (a call with a shader
round-trips the wire, diffs when its values change), two real pages with the `online-test`
skill.

**Docs.** `docs/rendering.md` and `docs/drawing.md` (with examples: a flash, smoke), the
online pattern (`since: this.hitAt` and `time`, instead of a value changing every update) in
`docs/players.md` or `docs/rendering.md`.

### 6. Bandwidth, measured

**Goal.** Numbers before building further. With the `online-test` skill, a host and a guest:
the same scene with and without shaders (say 50 actors with an animated shader value, then
with the `since` pattern), bytes per second sent. Record the numbers in the log and in
`decisions/drawing.md`'s Online **Open**. If shaders cost much more than animated sprites
already do, stop and show the user the numbers before section 7.

### 7. A game's own `render.ts`

**Goal.** The pipeline becomes the game's to own.

- **Ask the user first** the one open question of `decisions/drawing.md`: the names in
  `frame` (one `things` list, or actors and placed sprites apart; what a thing shows:
  position, layer, creation order, values, its class?). Record the answer there.
- Export the building blocks' types from `runtime/index.ts` (`Frame`, `Target`, the thing's
  type), documented for someone writing a pipeline; `npm run dts`.
- `server/layout.mjs`: `RENDER_FILE = 'render.ts'`; `server/build.mjs` puts it in game.js's
  entry when it exists; `server/rules.mjs` checks it like the game's code;
  `server/gametypes.mjs` writes `runtime/render.ts` into `lucarne/render.ts`.
- A game's `render.ts` replaces the engine's; a game's `shaders/sprite.glsl` (fill, text)
  replaces the base one. When what the engine feeds a base file changes, an old copy fails
  with a type or compile error, never draws wrong.
- `runtime/phase.ts`: a `render` phase; `random()`, the world and `screen.set` throw there,
  naming the line and what to do instead (and the table of `docs/scripts.md`).
- `targets` at game density and the camera-fraction lines work as the decision shows.
- The Code page (`editor/src/code/`) lists and edits `render.ts` and `shaders/*.glsl` when the
  game has them; it never creates them.
- `docs/rendering.md`: copying and owning the pipeline, targets and density with the camera
  lines, passes, blending, `keep`, sorting, and the palette-shadows example (`keep`
  see-through into a mask, a pass with `shadowOf()`), shown in the guide, shipped nowhere.

**Tests.** A game with its own `render.ts` (a game-pixel target, a pass) in the recording
backend; the phase errors; the build with and without `render.ts`; types.

### 8. `screen.set` values

- `render.ts` declares `export const values = { night: number(0) }`; `server/gametypes.mjs`
  types `screen.set` from it. A game without its own `render.ts` has no values (a type error
  says why).
- `screen.set()` records a call: in an actor's `draw()` it labels that thing
  (`thing.values`), in the game service's `draw()`/`ui()` the frame (`frame.values`);
  elsewhere it throws. Not set in an update: the default. Per viewer. Never interpolated.
- It travels as a call (the wire does not change).

**Tests.** Recording, defaults, per viewer, the wire, the phase errors. **Docs.**
`docs/rendering.md`, `docs/services.md` (the game service sets frame values).

### 9. Wrap-up

- `decisions/drawing.md`: from "not built yet" to built, the steps removed, what changed
  while building kept.
- The guide read through as a person and an agent would: `docs/rendering.md` complete,
  `docs/README.md`'s index and topics, every page that said "canvas" or "shade".
- `npm run bench` budgets reviewed; the online numbers stated.
- Tell the user this file can be deleted.

## Log

Each session fills its block when its section is done. Status: `todo`, `in progress`, `done`.

### 1. Shadows out, shade ink removed
Status: done

- **Runtime.** `runtime/shade.ts` became `runtime/palette.ts`: only `shadowsOf`, `darkerIn`,
  `oklab`. `shadowsOf` now covers every palette color, `#rrggbbaa` included; a chosen shadow
  may be any palette color; the guess runs `darkerIn` on the colors of the same opacity only
  (alone at its opacity, a color is its own shadow). Nothing in the runtime calls it yet:
  `GameData.palette`/`shadows` still arrive, unused, for section 4's `shadowOf()`.
- `runtime/screen.ts`: the whole shadow section is gone; `paint` and `fill` draw directly.
  `beginLayer`, `beginLayerActors`, `endLayer`, `beginGround` and the `phase` variable are
  removed; `beginDraw()` takes no argument (it clears and resets the written text) and is
  called once per frame by `paintPicture` and by `drawActorOn`. `paintPicture` is now plain:
  ground, then per layer `drawMaps` and the sorted things, then the UI.
- **Editor.** `SHADE`/`isShade` removed from `editor/src/color.ts`; the shade button
  (`#palette-shade` in `editor/index.html`), its CSS and the S key are gone. Swatches show
  their color over a checkerboard (`background: linear-gradient(var(--c), var(--c)), checker`),
  no shadow band; the shadow is in the swatch's title. The color dialog accepts `#rrggbbaa`
  (canonicalized through `colorToHex(hexToColor())`, so `ff` is dropped and `00` refused) and
  offers every palette color as a shadow; the color picker keeps the typed opacity.
  `pixels/view.ts` draws pixels as saved, the checkerboard over see-through ones
  (`checkerSeeThrough`). Picking keeps a pixel's exact color; Darker/Lighter work on
  see-through colors.
- **Migration.** `HALF_BLACK` and `Project.addHalfBlack()` (`editor/src/project.ts`): re-reads
  palette.json, appends `#00000080` if missing, saves. `pixels/app.ts` calls it after the
  board loads when `Editor.uses(color)` finds a half-black pixel. It is condition-based, not
  remembered: a person who removes `#00000080` while art still uses it gets it back at the
  next load (matches "while the art uses it").
- **Tests.** `tests/shade.test.ts` deleted (its canvas-recording shadow tests tested what is
  gone); the shadow rules, the guess by opacity and the migration are at the top of
  `tests/palette.test.ts`; picking in `tests/core.test.ts`; see-through shading in
  `tests/brush.test.ts`.
- **Checked** in the browser on a throwaway game with a `#00000080`/`#ff000080` sprite:
  the board, the palette gaining `#00000080` once, the color dialog, and `?play` with
  `lucarne.picture()` (half black over `#3355ff` reads `#192a7f`: blended, as saved).
  `npm run bench` passes.
- **For section 3.** The 2D painter is now trivially "drawImage with rounding": parity has no
  shadow pass to match. A risk to keep in mind: `editor/src/png.ts` decodes through a 2D canvas
  (premultiplied), so a colored see-through pixel at low opacity may not read back as exactly
  the color saved (black is exact). WebGL textures should upload with
  `UNPACK_PREMULTIPLY_ALPHA_WEBGL` false and blend straight alpha as the decision says.

### 2. WebGL2 spike
Status: done

Nothing committed but this block. The spike was a stand-in for the 2D context the painter
uses (`drawImage`, `fillRect`, `clearRect`, `save`/`transform`/`restore`), backed by WebGL2
and handed to `attachScreen` as a fake canvas, so `paintPicture`, `drawMaps` and
`drawTurned` ran unchanged on it. One program: a vertex per corner (display-pixel position,
texel uv, color, textured flag), fragment `texelFetch(sheet, ivec2(floor(uv)))` or the color,
output premultiplied. Measured in the Browser pane (Chromium 156, ANGLE on Metal, this Mac).

- **Parity: exact.** 0 differing pixels against the 2D painter on `tests/example-game/`
  (title, walking both ways at fractional x, the dialogue panel and text) and on the fake
  large game (four camera positions with tiles and placed sprites), at scales 1 to 6 and
  `alpha` 0.25 to 1; and synthetic: all 8 turns of 5×3, 4×3, 16×9 and 7×2 sprites centered
  as `drawPlacedSprite` does (half-pixel offsets at odd scales included), see-through
  colored pixels (alpha 1 to 255) over opaque and transparent ground, a `#ff000080` fill.
  What makes it exact, to keep in section 3:
  - quads in display pixels from the same `px()` rounding (the GPU does no rounding of its
    own: positions arrive whole, or half for turned sprites, and both painters sample at
    pixel centers the same way);
  - `texelFetch` at `floor(uv)`, uv interpolated across the quad (never normalized
    coordinates or a sampler: no filtering question at all);
  - textures uploaded with `UNPACK_PREMULTIPLY_ALPHA_WEBGL` false and
    `UNPACK_COLORSPACE_CONVERSION_WEBGL` `NONE`; the context `premultipliedAlpha: true`,
    `antialias: false`; the shader outputs `rgb * a, a`, blended `ONE, ONE_MINUS_SRC_ALPHA`;
    readback unpremultiplied with `round(c * 255 / a)`, rows flipped.
  - Sheets are canvases (`toCanvas` in `editor/src/play/gamedata.ts`): both painters read the
    same premultiplied pixels, so section 1's PNG decoding risk does not break parity; it is
    a question of exactness against the saved file only (uploading decoded bytes instead of
    the canvas would settle it, if wanted).
- **Speed: an atlas is needed; batching by texture is not enough.** A draw call costs about
  12 µs here whatever the vertex upload (2000 `drawArrays` from one buffer: 24.9 ms). The
  fake large game's screen is only ~259 quads from 5 sheets, so everything passes there
  (per frame at scale 6: 2D 0.22 ms, one call per quad 3.9 ms, batched by texture 8 calls
  0.14 ms, atlas 1 call 0.08 ms). But the y-sort interleaves sheets: 2000 quads from 40
  sheets in turn, 1920×1056, cost 2D 1.4 ms, batched by texture 24.6 ms (2000 calls), atlas
  1.16 ms (1 call); 5000 quads: 2D 4.0 ms, atlas 1.9 ms. **Recommendation:** every sheet
  (sprites, tilesets, font sheets) shelf-packed into atlas pages of 4096² (the safe floor;
  `MAX_TEXTURE_SIZE` is 16384 here), a sheet larger than a page in its own texture, fills in
  the same program (no texture switch for a rect), one vertex upload per frame, a call only
  when the page changes. Section 5's shaders break batches per program: that cost is the
  game's, visible.
- **Text.** The 2D painter draws text from tinted canvases that fill in glyph by glyph
  (`Font.tinted`): a texture made once from one would miss glyphs added later. Section 3's
  `text.glsl` tints the font sheet itself (glyph alpha × color) and never uses tint canvases.
- **Comparing images: in the page, driven through the Browser pane.** No change to the repo
  was needed: start `lucarne dev` with Bash on scratch copies (`cp -R tests/example-game`,
  `node scripts/fake-game.mjs <dir>`) on free ports (5177, 5178), put the comparison script
  in the game folder, load it as a module from a Blob after replacing an origin placeholder
  (`fetch('/__lucarne/fs?path=spike.js')`), importing the engine's own module instances
  from `/@fs/Users/…/runtime/*.ts` (same URL, same instance as the editor's). It paints
  `pictureOf(players[0])` with both painters into `OffscreenCanvas`es at any scale and alpha
  and diffs (`getImageData` vs `readPixels`). Recommended for sections 3 onward: the same
  script, with the 2D painter the editor keeps on one side and the real WebGL2 painter on
  the other. Add the paths to `.claude/launch.json` only if it is reused often.
- **Context loss** (`WEBGL_lose_context`): `webglcontextlost` must be `preventDefault`ed for
  `webglcontextrestored` to come. While lost, painting throws nothing (GL errors only:
  37442 `CONTEXT_LOST_WEBGL`), so the game can keep updating. After restoring, every old
  object is dead (`isTexture` false, drawing draws nothing, error 1282): rebuild the
  program, buffers and atlas pages from the sheets, lazily on next use; it took 2.8 ms for
  the fake game's screen. In a test, call `restoreContext()` only after the lost event has
  come, or nothing is restored.
- **`lucarne.picture()`**: painting at scale 1 into a 320×176 WebGL2 canvas and reading it
  back matched the 2D picture exactly; `readPixels` of that size costs 0.35 ms. Section 3
  can render it into a target of density 1 in the screen's own context and read that back,
  instead of a second context (which would need its own textures).
- **Risks for section 3.** Only Chromium was measured: the person plays in Safari (and
  WebKit's WebGL2 is ANGLE on Metal too, but its rasterization of half-pixel quads is
  unchecked): run the comparison in Safari once the real painter exists (the comparison
  script works on any page with `/@fs`, so a Safari tab on the scratch server does it).
  Firefox unmeasured. `npm run bench` runs in node without a GPU: its budget can cover the
  CPU side only (building the vertex list through the recording backend), not GPU time.

### 3. The WebGL2 screen
Status: done

- **Where it is.** `runtime/paint.ts`: the one expansion of calls, tiles and placed sprites
  into quads (moved out of `screen.ts`, the same `px()` rounding), the `Painter` interface,
  `Quads`, and `newArt()`/`artGeneration()` (bumped by `loadGame`, so the atlas lets an older
  game's art go). `runtime/frame.ts`: `Frame`, `Target` (`draw`, `pass`, `clear`), `Thing`,
  building the frame from a picture, `attachScreen(painter, scale)`, `paintPicture`,
  `pictureImage` (for `lucarne.picture()`), `writtenText`, and `useRender(fn)` (@internal:
  another pipeline, reset by `loadGame`; the tests use it, section 7 will give it the game's
  `render.ts`). `runtime/render.ts`: the engine's pipeline, 10 lines. `runtime/gpu/`:
  `webgl.ts` (the painter, one per canvas), `atlas.ts` (shelves, pages from 256 doubling to
  4096, a larger sheet on its own), `glsl.ts` (assembly), `raw.d.ts` (`?raw` for
  `scripts/dts.mjs`). `runtime/shaders/`: `lucarne.glsl` (the prelude), `sprite`, `fill`,
  `text`. `runtime/canvas.ts`: the 2D painter (the editor's `drawActorOn`, the tests),
  `drawTurned`, and the font tinting moved out of `Font` (only the 2D painter needs it;
  `Font.sheet` is now `@internal` public). `runtime/colors.ts`: colors read and checked.
- **The runner** makes its painter once (`painterOf(canvas)`, WebGL2), inside `start`'s try:
  without WebGL2 the game fails at start with "This browser cannot show the game: it has no
  WebGL2…". `tests/browser.ts` sets `setPainterOf` to the 2D painter (node has no WebGL2).
- **Decided while building** (recorded in `decisions/drawing.md`, tell the user if any is
  wrong): colors are `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` and `rgb()`/`rgba()` only,
  checked at the call (`screen.clear`/`rect`/`text` throw at the game's line); the user's
  games (tiny-town, lutin) use hex and `rgba()` only. `time` is in seconds. Not asked, as
  they are reversible and the user was away.
- **Shaders.** A file's `uniform <type> <name>;` lines become globals filled from the quad's
  vertices (4 × vec4, a vec3/vec4 never across two), so things with the same shader and
  different values batch; `uniform sampler2D x;` becomes `uniform Input x;` (a struct of the
  texture, origin, size, density, premultiplied), read with `picture(x, at)`. Structs with a
  sampler compile as function parameters in Chromium. The file is preceded by `#line 1`, so
  compile errors already count its own lines. A quad's `color` goes to its shader's `color`
  value: section 5 generalizes this to a call's shader values. `keep` is a `discard` in
  `lucarne_finish`; `blend` is normal (ONE, 1-SRC_ALPHA), add (ONE, ONE), multiply (DST_COLOR,
  1-SRC_ALPHA). Targets are y-down like the screen (the screen flips in the vertex shader).
- **Checked in the browser** (Chromium, the Browser pane) with the spike's method: scratch
  copies served with `node bin/lucarne.mjs dev <dir> --port 5177/5178` started from Bash
  (`preview_start` cannot read `~/Documents` through `sh`), and a script importing the
  engine's own modules. Import them by the URLs `performance.getEntriesByType('resource')`
  lists: after an edit Vite serves them with `?t=…`, and a plain `/@fs/` URL is then another
  instance. Results: **0 differing pixels** between the 2D and WebGL2 painters on the example
  game (title, walking both ways at fractional x, the dialogue panel and its text) and the
  fake large game (four camera positions), at scales 1 to 6 and alpha 0.25 to 1; all 8 turns
  of 5×3, 4×3, 16×9, 7×2 frames with see-through colored pixels over an opaque ground and
  see-through fills, scales 1 to 6. `lucarne.picture()` equals the 2D picture at scale 1.
  A display-density target passed to the screen equals drawing on it; add, multiply,
  `keep`, `offset`, `clear` give the expected pixels. Context loss: the game keeps
  updating, `picture()` is transparent, the screen paints again after restore. The World
  page shows actors. The web build (`exportGame`, served by `vite preview` on 5175) plays on a
  WebGL2 canvas. Paint time of the fake game's frame at ×6: 0.06 ms CPU (0.2 ms with the
  GPU waited), the 2D canvas 0.13 ms. `npm run bench`: a 15,000-actor frame 0.46 → 0.82 ms
  (now writing every vertex; budget 16.7 ms).
- **Surprise: the spike's straight upload was not exact.** Sheets are canvases, which keep
  pixels premultiplied; uploaded straight, a see-through art pixel over a color landed one
  step off the 2D canvas (the spike's synthetic sheets hid it). Now uploaded with
  `UNPACK_PREMULTIPLY_ALPHA_WEBGL` true and `picture()` unpremultiplies: exact. Where the
  *result* is see-through, `read()`'s unpremultiplying may round one step otherwise than a
  2D canvas's `getImageData` (the premultiplied pixels kept are identical, checked).
- **Tests.** `tests/render.test.ts` (the pipeline's order, placing through the camera,
  targets/pass/blend/keep/offset recorded, colors, the atlas, shader assembly, vertices, no
  WebGL2). `tests/painter.ts` is the recording painter. The old drawing tests in
  `runtime.test.ts` run unchanged through the 2D painter (marker strings used as colors became
  real colors; the tint test moved to `canvas.ts`).
- **Not done, for later sections.** Safari and Firefox were not run (the person plays in
  Safari): run the same script there once possible. Online with two pages was not run (the
  guest paints through the same `paintPicture`; section 5 runs the `online-test` skill). A
  panel's pieces are sprite quads whose `at` is the piece's texels, so the stretched middle has
  `at` from 0 to 1 across it: section 5 must give a panel's shader `at` on the box drawn.
  `lucarne.ui()` notes the text of things drawn into the screen (not into other targets).
- **For section 4.** Shader sources come from `BASE_SHADERS` (`glsl.ts`); `programOf` in
  `webgl.ts` is where a game's shaders join them. `assemble` is where defaults
  (`uniform float density = 0.5;`) get parsed and stripped; the `#line 1` is already there
  for error lines. The prelude has `time`, `size`, `picture(at)`, `picture(Input, at)`, not
  yet `palette`, `nearest()`, `shadowOf()`.

### 4. Shader files
Status: done

- **The one reader** is `server/shaders.mjs` (+ `.d.mts`): `parseShader(name, text)` →
  `{ source, values: [{ name, type, at, value }], inputs, errors: [{ line, col, message }] }`,
  and `shadersType()` for lucarne.d.ts. Comments are blanked before reading; defaults are
  stripped in place (lines kept, so compiler lines are the file's); `value` is the default as
  numbers (zeros without one), ready for section 5. Values pack sequentially (no back-filling).
  It refuses: types other than float/int/bool/vec2/vec3/vec4/sampler2D, two uniforms on a line,
  bad defaults, a default on a sampler2D, `lucarne_` names, duplicates, more than 16 numbers,
  `#version`, `main`, a missing `vec4 draw(vec2 …)`, a bad file name, and the name `lucarne`
  (the prelude). **The runtime imports it** (`runtime/gpu/glsl.ts`'s `assemble`): the first
  runtime → server import, so the layout of values is computed in one place.
- **Layout.** `SHADERS_DIR`, `ENGINE_SHADERS_DIR` (`lucarne/shaders`), and `shaders: ['glsl']`
  in `EDITOR_FOLDERS`: that alone gives the web build (`export.mjs`), GitHub sync (`github.ts`,
  kind "Shader") and the file watcher. `RENDER_FILE` is not added yet (section 7).
- **Server.** `gametypes.mjs`: `gameShaders()` (base then the game's, base winning a same name
  for now), `shaderErrors()`, the `type Shaders = …` line replaced like Tag/Layer/Tileset,
  `runtime/shaders/*.glsl` copied into `lucarne/shaders/` (stale ones removed). `build.mjs`
  puts the parse errors first in `typeErrors` and rebuilds when a `.glsl` changes; its log and
  Play's message now say "errors to fix (its code's types, its shaders)".
- **Runtime.** `GameData.shaders` (`{ name, source }` as saved) → `newArt(data)` in `paint.ts`
  keeps the game's shaders and palette (`gameShaders()`, `gamePalette()`, shadows completed by
  `shadowsOf`). `glsl.ts`: `shaderSource(name)` (base first), `shaderNames()`. `webgl.ts`:
  programs and the palette texture are dropped with the art at each `loadGame`; the palette is
  an RGBA32F texture on unit 1 (rows: color, Oklab+alpha, shadow), so pass inputs moved to units
  2+; `shaderErrors(shaders)` compiles in an `OffscreenCanvas` context of its own (lost after);
  `compileErrors(log)` maps `ERROR: 0:N:` to file lines. `runtime/shader.ts` holds the
  game-facing `Shaders` type (exported, so it lands in lucarne.d.ts).
- **Prelude palette blocks** (recorded in `decisions/drawing.md`): `paletteSize` (a global set
  in `main`, like `size`), `palette(i)`, `nearest(c)` (Oklab distance + alpha², over all colors),
  `shadowOf(c)`; without a palette both give `c`.
- **Editor.** `Project.loadShaders()`; `gameDataFrom` reads them; `gameVersion` includes them.
  Play compiles them after the code check and blocks like type errors (`this.typeErrors`, so
  `lucarne.typeErrors()` lists them); the web build's player throws at start on a compile error.
  The OPFS editor gets the same check (no server: compile only, which includes the parse).
- **Decided without asking** (the section's call, reversible): compiling in the browser, not
  the server; parse errors in the server's typeErrors; a float default may be written `1`;
  game shaders named like a base one are typed and checked, but the base one draws until
  section 7.
- **Checked in the browser** (Chromium, scratch copy of the example game on 5177 from Bash):
  real compile errors land on the file's lines (`#line 1` holds); Play blocked by a compile
  error and by a parse error (from the server), with the message and `typeErrors()`; palette
  blocks give exactly the expected colors (`palette`, `nearest` of a shifted color, `shadowOf`,
  see-through ones, `paletteSize`); 0 differing pixels 2D vs WebGL2 at scales 1/3/6, alpha
  0.25/1; the web build (`web-build`, 5175) contains `game/shaders/` and plays. Bench holds.
- **Tests.** `tests/shaders.test.mjs` (the reader), `types.test.mjs` (typed values, copies),
  `build.test.mjs`, `export.test.mjs`, `render.test.ts` (game shaders reach the painter, the
  palette, `shaderErrors`/`compileErrors`), `net.test.ts` (the version changes with a shader).
  `tests/browser.ts`'s `OffscreenCanvas` now has no `webgl2` context (it answered 2D before).
- **For section 5.** Values have defaults (`value`) but `writeQuad` still fills only `color`:
  a call's shader values, and defaults for the ones not given, go there. `Shaders` in
  lucarne.d.ts is the type `shader()` and `.with()` take (Partial of it). A sampler2D value is
  typed `Sprite`; the painter binds inputs only in `pass` so far. Safari still unchecked.
- **For section 7.** `shaderSource` and `gameShaders()` (gametypes) let the base win a same
  name: flip both when a game owns its pipeline; the Code page does not list `.glsl` yet.

### 5. Shaders wherever a color goes
Status: done

- **API.** `runtime/shader.ts`: `shader(name)` and the immutable `Shader` (`name`, `.with()`;
  `values` @internal), exported with its type from `runtime/index.ts`. `.with()` checks each value
  against the file (`layoutOf`, `parseShader` cached per `artGeneration`), so a wrong name or
  type throws at the game's line. `screen.clear/rect/text` take `string | Shader`
  (`Paint` in `screen.ts`); `screen.sprite(s, shader?)` and `screen.panel(…, shader?)` a shader
  after (`panel` now also refuses a non-sprite). `Call` carries `color: Paint` or `shader?`.
- **Quads** (`paint.ts`) gained `look` (the call's `Shader`, null for a base one) and `w`, `h`
  (the size in game pixels, `at` going 0 → w across the quad). **A panel is now one quad**
  (`sw`×`sh` the frame, `w`×`h` the box): the prelude's `picture(at)` stretches the middle
  row/column itself (a vertex attribute `a_frame`, the art's own size, zero for a fill so
  `picture()` reads nothing; VERTEX_FLOATS 24 → 26), the 2D painter cuts it into nine pieces
  (`paintPanel` in `canvas.ts`, clipped when the box is smaller than the frame: both painters
  used to draw edges outside such a box). A shader's `at` on a panel is the box.
- **WebGL2** (`gpu/webgl.ts`): `valuesOf(program, quad)` gives the 16 numbers (`packedValues` of
  the look, cached per Shader; else the defaults, with a base fill's/text's color); `writeQuad`
  takes them. A `sampler2D` value is a sprite: bound per run on units 2+ (`bindSprites`), the
  run broken when the look changes for a shader with inputs; `Input` got `mirrored`.
- **2D painter**: a call with a game's shader draws its base look without it (sprite as saved,
  glyph untinted, rect nothing).
- **Wire**: a paint is a color string or `[name, values]`, a sprite value `[name, frame(, 1)]`,
  numbers `toPrecision(6)`; sprite/panel calls append the shader (sprite: the flip slot is then
  always written). A guest without the shader drops the call (cannot happen: versions match).
- **Decided without asking** (recorded in `decisions/drawing.md`, reversible): `clear` takes a
  shader; text runs it per character; six significant digits online; the 2D base look.
- **Checked in the browser** (Chromium, scratch copy of the example game on 5177 from Bash, the
  same module-import comparison as section 3): 0 differing pixels at scales 1/2/3/5/6 between the
  2D and WebGL2 painters on panels of every shape (fractional, 2×12, 3×3 smaller than the 9×9
  frame), the example game's picture, an identity shader on sprites/panels (= base), a red
  `picture(at).a` text shader (= red text), a flat shader rect (= the color, see-through), a
  sprite input read by a rect (= the sprite, mirrored too). `time` in a game's own flash shader
  (white for 0.5 s after each second) shows on exactly the expected updates.
- **Online, two headless Chromes** (the `online-test` skill, on the scratch game, a service that
  hosts on north and joins from a field set by the page): the guest joined, showed the host's
  flashing hero and a sprite-input rect; `lucarne.picture()` on host and guest byte-identical.
- **Tests.** `render.test.ts` ("shaders on calls": making/checking, quads and vertices, a panel
  as one quad, the 2D base look), `net.test.ts` (a call with every kind of value round-trips,
  diffs when a value changes), `types.test.mjs` (`shader()` typed by name and values).
  `npm run bench`: a 15,000-actor frame 0.73 ms.
- **For section 6.** The scratch driver that worked: Chrome headless with the skill's flags,
  `Page.navigate`, `Runtime.evaluate`; host/join through a game service, since `net.host()` is
  a script. Resume the play bar's pause after `lucarne.step`, or nothing is sent. Node 22's
  global `WebSocket` is enough for CDP. `lucarne.online().bytes` is the per-update figure.
- **Not done.** Safari and Firefox still unchecked (the person plays in Safari).

### 6. Bandwidth, measured
Status: done

Nothing committed but the numbers (here and in `decisions/drawing.md`'s Online, which no
longer says **Open**). A scratch game in the scratchpad: 50 `Dot` actors (the example game's
`hero-walk`, one screen), a `bench` service whose `mode` the test page set, a `glow.glsl` with
`amount` and `since`; served by `node bin/lucarne.mjs dev <dir> --port 5177` from Bash; two
headless Chromes (section 5's driver, with the service's fields set through
`serviceNamed('bench')` instead of keys); the real meeting point, one room. Each scene ran 3 s,
then `lucarne.online().bytes` (host, one guest) sampled every 100 ms for 5 s; min and max
stayed within ±10% (±25% for animated sprites, whose frames change in bursts).

| 50 actors | bytes per update | kB/s at 60 |
| --- | --- | --- |
| still sprites | 114 | 6.8 |
| animated sprites (a frame every 120 ms) | 368 | 22.1 |
| still, shader `since` (each flashes every 2 s) | 144 | 8.6 |
| still, a shader value changing every update | 3,631 | 217.9 |
| moving every update | 1,442 | 86.5 |
| moving, shader `since` | 1,470 | 88.2 |

- **Per actor sent again:** ~37 bytes with a plain sprite call, ~70 with a shader and one
  value. Position changes go apart (`at`), so a constant shader adds nothing to a moving actor.
- **Verdict.** The `since` pattern costs about what still sprites do. A value changing every
  update is ten times animated sprites, 2.5 times moving actors: the price the decision
  foresaw, taught by the guide (section 5 wrote the pattern), not a reason to change the wire.
  The guest showed the host's flashes (`lucarne.picture()`), so the scene was really drawn.
- **For section 7.** Ask the user the open question on `frame`'s names first (the handover
  says so); the user also sees these numbers in the session's report.

### 7. A game's own render.ts
Status: done

- **Asked the user** the open question: one `things` list per layer (actors and placed sprites
  together, as built), and a thing shows `x`, `y`, `order`, `layer` (+ `values` in section 8),
  nothing more (no class name). Recorded in `decisions/drawing.md`, which no longer has an Open.
- **Runtime.** `index.ts` exports the types `Frame`, `FrameLayer`, `Target`, `Thing`,
  `DrawOptions`, `Blend`, `Keep` (no DOM leaked; `npm run dts`). `runtime/render.ts` now imports
  `type { Frame } from 'lucarne'`, so it is copied word for word: the repo's `tsconfig.json` and
  `scripts/dts.mjs` map `lucarne` to `runtime/index.ts` (type-only, Vite never resolves it).
  `engine.ts`: `GameModule.render`, registered by `importGame` (`useRender`, reset by
  `loadGame`); not a function → a clear error. `frame.ts`: `runPipeline` runs it in the new
  `render` phase and blames errors on `render.ts` when it is the game's. The runner's guest
  path now guards `paintPicture` (a game's pipeline can throw there too).
- **Render phase** (`phase.ts`): `checkWorld(what)` throws in `render`, called by `find`,
  `byId`, `actorsIn`, `use`, `map`, `mapAt`, `tileAt`; `random()` and `screen` drawing have their
  own messages; `checkChange` refuses every change ("the pipeline only places what the frame
  holds"). The objects `camera`, `time`, `players`, `input`, `game` are not guarded (getters
  everywhere would cost a hot path): `render.ts` gets `frame.camera` and `frame.time`, and the
  guide says what it sees.
- **`pass` takes a Shader too** (`string | Shader`): the only way to place a game-pixel world by
  the camera's fraction, which needs a value. `Painter.pass` gained `look`; WebGL2 fills its
  values with `valuesOf`; a sprite value on a pass's sampler2D, or an input that is not a
  Target, throws. Recorded in the decision as decided while building.
- **Base shaders replaced**: `shaderSource` (runtime) and `gameShaders` (gametypes) now let the
  game's `shaders/sprite.glsl` (fill, text) win, whether or not it owns `render.ts` (the
  decision says "a game's file of the same name replaces the engine's"). `replacingErrors`
  (`server/shaders.mjs`) makes a copy that drops or retypes a value the engine declares
  (`color`) an error, in the build's type errors and in `assemble` (so Play and the OPFS
  editor too): never draws wrong.
- **Server.** `layout.mjs`: `RENDER_FILE`, `ENGINE_RENDER_FILE`; `isCodeSource` includes
  `render.ts`. `build.mjs`: `export { render } from …` in the entry when it exists (rebuilds on
  change through `isCodeSource`). `rules.mjs`: `gameSources` ends with `render.ts`, checked like
  code, plus "exports `render`". `gametypes.mjs`: `render.ts` in the tsconfig's `include`,
  `lucarne/render.ts` written. `/__lucarne/code` lists `shaders/*.glsl` after the code.
- **Editor.** The Code page has a fourth tab, **Drawing** (`DRAWING`, `groupOf`, `fileLabel`
  in `code/code.ts`): `render.ts` and `shaders/*.glsl`, shown only when the game has one, no New
  button, Delete only (no Rename). A `.glsl` opens as plain text with no language server; its
  parse errors show from the build. `button.list-new[hidden]` needed CSS to hide.
- **Checked in the browser** (Chromium, scratch copy of the example game on 5177 from Bash):
  a copy of `lucarne/render.ts` as `render.ts` gives pictures identical to the engine's (7 of
  7); the guide's game-pixel pipeline (`present.glsl`) 0 differing pixels at scale 1, and a
  shift of 1 moves the world one pixel (the UI not, as written); the guide's palette-shadows
  example runs and turns the background under see-through rects into its shadow; `random()` in
  `render.ts` stops the game with "render.ts: random() in render.ts…" linked to its line; the
  Drawing tab lists the files, hides when there are none.
- **Tests.** `render.test.ts` (a game's pipeline replacing the engine's and reset by
  `loadGame`, the phase errors blamed on render.ts, pass values, the camera lines, base shaders
  replaced and refused), `build.test.mjs` (render.ts in game.js, its rules, its types, a base
  copy without `color`), `types.test.mjs` (`lucarne/render.ts` word for word, a game's own
  type-checks), `code.test.mjs` (the Drawing group). `npm run bench`: 15,000-actor frame 0.76 ms.
- **Not done.** Online with two pages and the web build were not run with a game's own
  `render.ts` (both run the same `game.js` through the same `importGame`); Safari still
  unchecked.
- **For section 8.** `screen.set` belongs in `screen.ts` (`record()` already refuses drawing in
  `render`), `Thing` gets `values` and `Frame` gets `values`; the `checkWorld` message says "a
  shader's value can carry it": point it at `screen.set` then. `render.ts`'s `export const values`
  needs the build's entry to export it too (`build.mjs`, next to `render`) and `GameModule`.

### 8. screen.set values
Status: done

- **Runtime.** `screen.set(values)` (`runtime/screen.ts`) records a call `{ op: 'set', values }`;
  the same module keeps what render.ts declares (`declareValues`, from `values.ts`'s new
  `declarationOf`; reset by `loadGame`, set by `importGame` with game.js's `values`, errors
  blamed on render.ts) and reads values back (`valuesOf(...lists)`: over the defaults, the last
  set wins, cached per recorded list). `Thing.values` is a getter (computed only when a
  pipeline reads it: 15,000 actors cost nothing more), `Frame.values` is the ground's then the
  UI's. `RenderValues` exported (`npm run dts`). `paint.ts` skips the call; `phase.ts`'s
  render message now points at `screen.set`. Throws: outside recording, in render.ts (its own
  message), without declared values, a name not declared, a wrong value (`shapeOf`, now
  exported from `values.ts`).
- **Wire.** `['v', values]`, numbers exact (not six digits: things may be sorted by them).
- **Build.** The entry now writes `export * from render.ts`, so `values` comes when it exists
  and nothing breaks when it does not.
- **Types** (`server/gametypes.mjs`): `RenderValues` is replaced by `typeof import('../render')
  extends { values: infer V } ? …Decl<T> → T… : { "render.ts declares no values…": never }`,
  TypeScript reading render.ts itself; the circular import (render.ts imports `Frame`) is fine.
  Without render.ts, `{ "Only a game with its own render.ts has values…": never }` behind a
  condition that always holds (`0 extends 1 ? never : …`): **surprise**, a plain alias makes tsc
  print `Partial<RenderValues>` and hide the reason; a conditional makes it print the type.
- **Decided without asking** (recorded in the decision, reversible): the kinds of values, the
  frame's from draw() then ui(), placed sprites and tiles holding defaults, exact numbers online.
- **Checked in the browser** (Chromium, scratch copy of the example game on 5177 from Bash) with
  the guide's own example (`render.ts` and `dusk.glsl` copied out of `docs/rendering.md`): the
  game service sets `night: 0.6`, coins `glow: true`; `lucarne.picture()` gives the background
  exactly its night color and the coins their own. Writing it found that the guide's example
  forgot `frame.ground`: fixed. Not run online with two pages: the wire is unit-tested and the
  call goes as the others do; Safari still unchecked.
- **Tests.** `render.test.ts` ("screen.set: values for render.ts": labels, defaults, per viewer,
  errors, kinds), `net.test.ts` (round trip, exact, diff), `types.test.mjs` (typed by render.ts,
  the two messages), `build.test.mjs` (`values` in game.js). Bench: one frame 0.06 ms.
- **For section 9.** `docs/rendering.md` has a Values section; `docs/scripts.md` a row for
  `screen.set`; `docs/services.md` a line. The decision's Values bullet is built.

### 9. Wrap-up
Status: done

- **Decision.** `decisions/drawing.md` says "Decided and built 2026-12-14"; the Steps list is
  gone, and the step numbers in "decided while building" became what was being built. The one
  thing left open is under the first bullet: Safari and Firefox were never checked (parity,
  shaders, online: Chromium only).
- **Guide read through.** `docs/README.md`: `render()` joins what runs by its name, and a bullet
  says how a thing looks (`draw()`, a color or a shader) versus where it goes (the pipeline),
  with shadows the game's. `docs/players.md`: a guest paints with its copy of the shaders and
  `render.ts` too. `docs/drawing.md`: the shade ink's history dropped from the `#00000080`
  line, a paragraph rewrapped. `docs/rendering.md` was complete as section 8 left it. No
  "canvas" or "shade" left that means the old painter (the editor's canvas is the board's).
- **Bench.** The frame budgets were 16.7 ms, a whole display frame, though a frame's CPU side
  shares it with the update and the GPU: now `FRAME_BUDGET`, 4 ms (`tests/bench/measure.ts`),
  for #1 and #4. Measured: the big game's frame 0.06 ms, 15,000 actors on one screen's maps
  0.78 ms, an update 5.2 ms. Online numbers: section 6's table, kept in the decision.
- **This file can be deleted.**
