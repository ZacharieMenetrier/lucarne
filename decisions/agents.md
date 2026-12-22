# Agent workflows

- **Instructions live in `AGENTS.md`.** The engine has a root file and area files that the
  root explicitly routes readers to. A game has its own root instructions and a version-matched
  guide in `lucarne/AGENTS.md`. Lucarne seeds the root notes and a `CLAUDE.md` import with the
  first guide. The game owns those root files after creation.
  **Why:** project discovery varies by client and launch directory. An explicit path from the
  root gives every agent the same guidance, and the import supports Claude Code versions and
  settings that load `CLAUDE.md`.
  **Rejected:** separate instruction bodies for each agent and committed symlinks.
- **Procedures use terminal commands and the browser.** Engine skills live in `.agents/skills/`.
  Claude Code has a discovery wrapper. Preview launch entries run the shared npm scripts.
  Games use the same `?play` and `window.lucarne` interface from a browser console or script.
  **Why:** the work can move between agents and people, with the same fixture and checks.
  **Rejected:** requiring a particular browser pane, vendor hooks, or an agent-specific game skill.
- **`log()`, shown in Play** (2026-12-22): game code writes values with `log()`; Play shows them
  in a panel, with who logged, the update and the line, and `lucarne.step()` returns them. An
  exported game logs nothing.
  **Why:** a person sees it without the browser's tools, an AI without a picture, and both see
  the same rows. A line that logs at every update is one row, so that it does not hide the rest.
  **Rejected:** `console.log` (it knows neither the actor nor the update, and shows out of the
  editor); a field to type commands in (what it changed would be neither in the code nor in the
  seed); levels, filters and settings.
