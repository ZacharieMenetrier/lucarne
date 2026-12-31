# Plugins

Decided 2026-12-22: tools anyone makes, each a page of the editor.

- **A plugin is a folder with a web page**, `index.html`; its tab is called what its `<title>`
  says. No manifest: a page already has a name and says what it loads.
  **Why:** any web tool becomes a plugin as it is, and an AI can write one in a file.
  **Rejected:** a module the editor imports, which would draw its panels with the editor's own
  code: every change inside the editor would break plugins, and a plugin could do anything.
- **They are the person's, in `~/.lucarne/plugins/`**, never in a game folder. A tool serves every game.
  **Rejected:** a `plugins/` folder in the game: opening a game made by someone else would run
  their tools.
- **A plugin's page is sandboxed, with an origin of its own**, and asks the editor for the game's
  files by messages (`editor/src/plugins/bridge.ts`). It reaches what the pages of the editor
  make, never the code: `game.js` runs with the editor's rights when the game plays, so writing it
  would be a way out of the sandbox. Its files are served with the same sandbox, or its address
  opened in a tab of its own would have the editor's origin.
- **A plugin adds a page, nothing else**: no buttons in the other pages, no hooks into saving or
  building. What it makes is files, which the editor shows as it does any other app's.
- **The Plugins page adds, shares and deletes them; it does not make one** (decided with the user,
  2026-12-25). Rejected: a "New plugin…" button, which wrote a page to start from: its code is
  written outside the editor anyway, and a folder put in place is listed at once. The guide has the example.
- **A plugin has a tab in the top bar only once pinned** (asked by the user, 2026-12-30): the
  Plugins page opens each, and its Pin button puts the tab there. Rejected: a tab for every plugin
  as soon as it is added, which filled the bar with tools used once in a while. Which are pinned
  is the person's, for every game, as the plugins are: `.pinned.json` in their folder, not the
  browser's memory, which the app and `lucarne dev` do not share.
- **Not in the editor without the server**: there, no folder holds them.

**Open:** plugins on the Community page. An item there is a small game folder, copied into the
game (`decisions/store.md`); a plugin is neither.
