# editor/

The editor, a web app served by `lucarne dev` (or built into `dist/` for the online
editor, which runs without it). `src/` holds the shell and what the pages share; each page has its folder:
`pixels/`, `world/`, `music/`, `sounds/`, `texts/`, `code/`, `store/`, `plugins/`, and `play/` (Play, `window.lucarne`, the
web build's player). `search/` is ⌘P, on every page. Every file starts with a comment saying what it is: `head -3` is the map.
`fonts/` and `sounds/` are presets a new font or sound starts from, copied into the game.

- **Logic without the DOM, tested with vitest.** Each page's state and tools live in a module
  with no DOM (`pixels/editor.ts`, `world/world.ts`, `music/music.ts`, `sounds/sfx.ts`,
  `code/code.ts`, `actors.ts`, `map.ts`…), tested in `tests/`; the page file only wires it to
  the screen. Put new behavior there, test it there, and use the browser only for what the
  interface shows.
- **Saving never loses a change.** Everything goes through `project.ts` and `storage.ts`, and
  each write replaces only the version of a file the editor read (`server/version.mjs`): a file
  another app changed (an AI, git) is shown, not overwritten. Autosave is `autosave.ts`, the
  same on every page; undo is `history.ts`. What a page does with a folder of files (songs,
  sounds) is `pagethings.ts`; what the browser remembers, `kept.ts`.
- **The same build runs with and without the server.** Without the local server it works from the
  browser's storage (OPFS) and syncs with GitHub (`github.ts`): no building code, no Code page,
  no Build page, no plugins there. Check what a change does when `storage.ts` is OPFS.
- **Names and places come from the server's files**: `server/names.mjs` (one rule for every
  name) and `server/layout.mjs` (the game folder). Never write a folder name or a name rule here.
- The look of every page is `src/style.css`; icons are `src/icons.ts` (Material Symbols).

## Testing the editor in the browser

Use `npm run preview:test-editor` from the engine checkout. It opens a disposable copy of
the example game at `http://localhost:5174`. Open the address in a browser and stop the
command when finished. Use a disposable game for editor changes.

For Community, the `test-store` launch entry opens a disposable game with the sample store
in `tests/example-store/` on the same port.
