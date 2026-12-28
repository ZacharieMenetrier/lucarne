# Actors in the editor

- **An actor draws its own preview** (decided with the user, 2026-12-28): the editor shows what its
  `preview()` draws, and never calls `draw()` by itself. **Why:** `draw()` is written for an actor
  whose `create()` has run, and the editor's has not: one that looks like something only once its
  scripts run showed nothing, and one that needed `create()` failed. `preview() { this.draw() }` says
  that `draw()` is right as it is, and never falls behind it.
  - **Without one, a dashed frame with its name.** Rejected: falling back to `draw()`. Nobody could
    then tell a preview from a guess.
  - Rejected: a sprite named in the header (`preview: sprite('guard')`). It repeats `draw()` and falls
    behind it, and shows neither several sprites, a color, nor a text.
- **Gizmos are drawn by the actor too, in `gizmos()`** (decided with the user, 2026-12-28), with the
  same `screen` as everything else. They are apart from `preview()` because an actor is clicked where its
  preview draws, and a range would cover its neighbors. One button shows or hides them all; they are on
  until turned off, so that one just written shows. While tiles are painted they hide, as links do.
