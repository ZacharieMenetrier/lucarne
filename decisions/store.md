# The store

Prototyped 2026-12-15, with a store on this computer (`lucarne dev --local-store <folder>`).
Nothing is online yet: until it is, the editor shows no Store.

- **An item is a small game folder**, `items/<name>/`, its files at their usual places
  (`sprites/`, `sounds/`, `game.json` for its tags), plus `item.json`: its title, its author and
  its license. Nothing lists its files: they are found, as in a game.
  **Why:** the engine already fixes where everything goes, so there is no format to invent, and
  an item is drawn in the editor like a game.
- **Adding copies.** The files become the game's own, to redraw. An item has no version and no
  update; adding it again makes another copy.
  **Rejected:** items as dependencies (npm, a lockfile, a folder never edited): versions to
  solve, and art nobody may touch. Copying was rejected for the engine's source
  (`decisions/platforms.md`) because the engine must stay one; art must become the game's.
- **An item takes the game's colors.** Each opaque color becomes the nearest of the game's
  palette (in Oklab, as Simplify measures them); see-through colors stay. The page shows the
  art in the game's colors before it is added, next to the art as drawn when they differ.
  **Why:** the palette is what holds a game's look together. **Rejected:** adding the item's
  colors to the palette, or asking each time.
- **Nothing is overwritten.** When a name is taken, every file of that kind in the item takes the same
  number (`slime2`, `slime-hop2`), so that they still read as a set.
- **Tags go by name.** A box's slot is the item's, so it becomes the game's slot of that name;
  a tag the game lacks is added, with what it collides with in the item. The pairs of tags the
  game already has are the game's, and never change.
- **The license goes with the file**, as a font's does: `sprites/slime.license.txt`. It follows
  the file renamed or duplicated, syncs with GitHub and is in the web build. Only CC0 and
  CC BY 4.0 are taken.
- **Art and sounds only, no code.** A game's code runs in the editor's own page, next to the
  GitHub token, and `server/rules.mjs` catches mistakes, not attacks. Code waits for Play to
  run where it cannot reach the editor.
- **Taking from the store is one click from every page, and one more to add** (2026-12-15): it
  is in the switch between the editors, not in the menu, and Add asks nothing (names, colors and
  tags have one right answer each). What is wrong can be changed after, as the files are the game's.
- **Submitting is done in the editor, without an account** (2026-12-15): Submit, on the page or
  in the ⋮ of a sprite or a sound, sends the files as they are. `checkItem`
  (`server/storeformat.mjs`) is the one check, run before sending, on arrival and when the store
  is read. What was submitted is never in the store before a person approves it. Files with a
  license beside them are not offered: they are someone else's.
  **Rejected:** asking for a GitHub account, which most who draw do not have.
- **One store, at one address in the engine**, like the meeting point (`decisions/online.md`):
  never a setting.

**Open:**

- The store online: its own repo, items by pull request, checked by `readStore`
  (`server/store.mjs`), served as static files (Cloudflare Workers Static Assets: free, no
  bill possible for serving them; R2 if uploads or large files ever need it). It must allow other origins
  (CORS), for the editor online. Then the editor gets its address, and `--local-store` stays to
  try an item.
- Submissions online: a Worker route next to the static files runs `checkItem`, then opens a
  pull request on the store's repo, with a token of its own for that repo only. Merging approves.
  Nothing is stored at Cloudflare, so nothing can be billed on the Workers Free plan. Open to
  anyone, it needs limits per address and per day, as the meeting point has, and to say in the
  dialog that a pull request is public at once. On this computer, approving is moving a folder.
- Who reviews, and how an item is taken down. Someone submitting hears nothing back.
- Tilesets, fonts, songs and instruments. A tileset fits only a game of its tile size. A new kind
  gets its filter on the page by being in `ITEM_FOLDERS`.
- The page reads every item as it opens: fine for tens, not for thousands.
