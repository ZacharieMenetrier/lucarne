# Input

Decided and built 2026-12-06:

- **A SNES pad, named by position**: the D-pad, `south` `east` `west` `north`, `l` `r`,
  `select`, `start`. The letters printed on pads differ, so the game reads `input.device`
  (`'keyboard'`, `'xbox'`, `'playstation'`, `'nintendo'`, `'gamepad'`, `'touch'`, `'mouse'`)
  and draws its own prompts.
- **All digital**, like a SNES: no analog values. A stick presses a direction past halfway.
- **Keyboard** (2026-12-31): the D-pad is the arrows and W A S D, `south` is Space and Z,
  `east` `west` `north` are X C V, `l` `r` are Q E, Shift `select`, Enter `start`. One layout
  serves a hand on the mouse (W A S D, Space) and a hand on the arrows (Z X C V). Before, the
  left hand had the buttons on Q W / A S / Z X and W A S D was unused: a game aimed with the
  mouse could not be played, since the arrows are under the hand that holds it. Prompts name
  the D-pad by the arrows and `south` by Space, the keys both layouts share. **Rejected:** a
  game choosing its keys (every game would, differently); a second layout switched on by the
  mouse (the same key would mean two things).
- **Pointers**: `input.pointers` (fingers, and the mouse, which hovers), in game pixels, per
  player, sent online. `yield* tap(area)` waits for a tap and takes it, as `press` does.
- **`input.hold(...buttons)`**: game code holds buttons for the next update, so a game's own
  touch pad presses the real buttons, and everything that reads buttons works with it.
- **Prompts name the printed key** (2026-12-13): `input.key(button)`, what the player's
  keyboard prints on the key of a button. The browser's layout where there is one (Chromium);
  elsewhere, the keys pressed, and one letter that only AZERTY or QWERTZ prints there tells
  the rest. The keys stay places: only their names follow the layout.
- **Rumble** (2026-12-24): `input.rumble(strength, updates)`, on the pad in hand only. One strength
  for both motors: which motor does what differs between pads, and a Steam Deck has neither.
  A weaker one never cuts a stronger one short, so a game needs no priorities. Sent to guests with
  their pictures, as sounds are.
- **No engine-drawn controller**: games draw their touch controls and turn fingers into
  buttons with `input.hold`.

**Why:** an on-screen controller is UI, which every game wants differently ([ui.md](ui.md)).
**Rejected:** analog input; rumble patterns and presets, which a game writes with a script; keys mapped by the letter printed (`KeyboardEvent.key`), which
would scatter the buttons on other layouts and change with Shift or a dead key; guessing the
layout from the language; a touch-only API; anything "touchable" decided by the engine.
**Open:** how Safari reports a Switch controller (by position? recognised as Nintendo?).
