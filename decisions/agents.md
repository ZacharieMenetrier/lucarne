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
