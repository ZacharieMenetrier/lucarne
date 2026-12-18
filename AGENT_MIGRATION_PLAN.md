# Agent support migration

Lucarne's engine and games use ordinary files, terminal commands, and a browser test interface.
The engine can be worked on directly, and games keep the documentation and types of the version
they run against. The rollout assumes fresh games.

## Engine checkout

- Root [AGENTS.md](AGENTS.md) points to the area instructions. Read the relevant area whether
  your client discovers nested instructions automatically or starts with just the root.
- Each `CLAUDE.md` is a one-line import of the adjacent `AGENTS.md`. The `online-test` skill
  lives in [.agents/skills/](.agents/skills/online-test/SKILL.md), with a discovery wrapper in
  `.claude/skills/` for Claude Code. The skill wrapper and the instruction imports have independent
  compatibility requirements.
- `npm run preview:test-editor` serves a disposable copy of the example game on port 5174.
  `npm run preview:web-build -- "path/to/export"` serves an extracted build on 5175.
  `npm run preview:site` serves the built site on 5176. Claude Desktop's preview entries call
  the same commands. The existing game preview on 5173 attaches to a server started by the user.

## Game folder

- `AGENTS.md` is the game's starting point and points to `lucarne/AGENTS.md`. `CLAUDE.md`
  imports the game's file. Lucarne creates missing root notes with the first guide and
  preserves existing files. The game owns both root files.
- `lucarne/AGENTS.md` is the generated engine reference. Its links point to the version-matched
  guide and types under `lucarne/`. Use the source checkout when running unreleased code.
- The root instructions work with clients that discover `AGENTS.md`, including Codex and
  Antigravity. The Claude import is the game-side compatibility file. Other clients can
  open the same game instructions directly.
- The CLI and the desktop app share this generation path. Commit the root notes and generated
  reference with the game so a fresh clone has them before the server starts.

## Verification

1. `npm test` and `npm run typecheck` cover the guide, imports, skill wrappers, and preservation
   of game notes. `npm run build` checks the editor and landing page.
2. Install Chromium with `npx playwright install chromium` and run `npm run smoke:browser`.
   This checks seeded play, a new game-code change built by the checkout, and a two-browser
   WebRTC connection using the local meeting point.
3. Check all three previews with disposable files. Check that the npm tarball and desktop app
   omit contributor instructions while an installed copy still produces the complete game guide.
4. When verifying an agent client, start a new session at the engine root and a separate one
   at the game root. Check the actual discovered files and skills before trying the workflow.
   Record the client surface and version. Claude imports, standard discovery, and
   browser availability are separate checks. For an engine change that affects a game, run
   an external test game against that same checkout.

See [the architecture decision](decisions/agents.md) and [the game test API](docs/testing.md).
