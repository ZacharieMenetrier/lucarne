# Input

Decided and built 2026-12-06:

- **A SNES pad, named by position**: the D-pad, `south` `east` `west` `north`, `l` `r`,
  `select`, `start`. The letters printed on pads differ, so the game reads `input.device`
  (`'keyboard'`, `'xbox'`, `'playstation'`, `'nintendo'`, `'gamepad'`, `'touch'`, `'mouse'`)
  and draws its own prompts.
- **All digital**, like a SNES: no analog values. A stick presses a direction past halfway.
- **Keyboard**: arrows, and the physical keys Q W / A S / Z X for `l` `r` / `west` `north` /
  `south` `east`, Shift `select`, Enter `start`. WASD and Space are not used.
- **Pointers**: `input.pointers` (fingers, and the mouse, which hovers), in game pixels, per
  player, sent online. `yield* tap(area)` waits for a tap and takes it, as `press` does.
- **`input.hold(...buttons)`**: game code holds buttons for the next update, so a game's own
  touch pad presses the real buttons, and everything that reads buttons works with it.
- **No engine-drawn controller**: games draw their touch controls and turn fingers into
  buttons with `input.hold`.

**Why:** an on-screen controller is UI, which every game wants differently ([ui.md](ui.md)).
**Rejected:** analog input; a touch-only API; anything "touchable" decided by the engine.
**Open:** how Safari reports a Switch controller (by position? recognised as Nintendo?).
