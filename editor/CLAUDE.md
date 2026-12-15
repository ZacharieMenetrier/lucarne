# editor/

The editor, a web app served by `lucarne dev` (or built into `dist/` for the online
editor, which runs without it). `src/` holds the shell and what the pages share; each page has its folder:
`pixels/`, `world/`, `music/`, `sounds/`, `code/`, `store/`, and `play/` (Play, `window.lucarne`, the
web build's player). Every file starts with a comment saying what it is: `head -3` is the map.
`fonts/` and `sounds/` are presets a new font or sound starts from, copied into the game.

- **Logic without the DOM, tested with vitest.** Each page's state and tools live in a module
  with no DOM (`pixels/editor.ts`, `world/world.ts`, `music/music.ts`, `sounds/sfx.ts`,
  `code/code.ts`, `actors.ts`, `map.ts`…), tested in `tests/`; the page file only wires it to
  the screen. Put new behavior there, test it there, and use the browser only for what the
  interface shows.
- **Saving never loses a change.** Everything goes through `project.ts` and `storage.ts`, and
  each write replaces only the version of a file the editor read (`server/version.mjs`): a file
  another app changed (an AI, git) is shown, not overwritten. Autosave is `autosave.ts`, the
  same on every page; undo is `history.ts`.
- **The same build runs with and without the server.** Without the local server it works from the
  browser's storage (OPFS) and syncs with GitHub (`github.ts`): no building code, no Code page,
  no Build page there. Check what a change does when `storage.ts` is OPFS.
- **Names and places come from the server's files**: `server/names.mjs` (one rule for every
  name) and `server/layout.mjs` (the game folder). Never write a folder name or a name rule here.
- The look of every page is `src/style.css`; icons are `src/icons.ts` (Material Symbols).

## Testing the editor in the browser

Never on the user's game. Start the `test-editor` preview config: a separate server on a
throwaway game folder, which `lucarne dev` creates (`npm run dev -- "$TMPDIR/lucarne-test-game"
--port 5174`; that is why `--port` exists). From a game's folder, where the Browser pane does
not see this repo's `.claude/launch.json`, start that command with Bash, in the background.
`test-store` is the same with the sample store (`tests/example-store/`), on a game of its own.
