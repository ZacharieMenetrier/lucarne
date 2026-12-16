# The store

Prototyped 2026-12-15, with a store on this computer (`lucarne dev --local-store <folder>`).
Online since 2026-12-16 (prepared: deployed once its repo deploys): the store's repo is
`lillaiwazz/lucarne-store` on GitHub, served at `https://lucarne-store.sebastiannolemo.workers.dev`,
on the user's Cloudflare account. Every editor shows it.

- **An item is a small game folder**, `items/<name>/`, its files at their usual places
  (`sprites/`, `actors/`, `game.json` for its tags, its layers and its tile size), plus `item.json`: its title, its author and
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
- **Nothing is overwritten.** When a name is taken, everything in the item takes the same number
  (`slime2`, `slime-hop2`), and what names it follows (a map's tilesets and sprites, a song's
  instruments), so that it still reads as a set. An item with code keeps its names, as the code
  uses them, and is refused, saying which, when the game has one of them. **Rejected:** renaming
  inside the code, which only guesses at what is a name.
- **Tags go by name.** A box's slot is the item's, so it becomes the game's slot of that name;
  a tag the game lacks is added, with what it collides with in the item. The pairs of tags the
  game already has are the game's, and never change.
- **The license goes with the file**, as a font's does: `sprites/slime.license.txt`. It follows
  the file renamed or duplicated, syncs with GitHub and is in the web build. Only CC0 and
  CC BY 4.0 are taken.
- **Layers go by name too**, the item's default one being the game's; a layer the game lacks goes
  next to its neighbors in the item. An item with code brings all its tags and layers: the code
  may name them.
- **Maps go right of the game's**, apart, and grow to the game's screen when they are smaller.
- **An item with tiles fits a game of its tile size only.** Scaling pixel art spoils it.
- **Everything a game folder holds can be in the store** (2026-12-16), in one item or several:
  an item of several kinds is a pack, which needs no format of its own. Not `services/game.ts`,
  `render.ts` or a base shader: there is one of each, and they are the game's. An item comes with
  all it needs, and a script imports only `lucarne` and the item (no npm, no `node:`). A particle
  effect is an actor: the engine has no particle system (two games want it differently).
- **Strangers' scripts wait for the editor to be safe from them.** A game's code runs in the
  editor's own page, next to the GitHub token, on the World page as in Play: an actor added is
  run without Play being pressed. `server/rules.mjs` catches mistakes, not attacks, and a review
  can miss one. So the store goes online with scripts only once a game's code runs where it
  cannot reach the token (an origin of its own); until then, online, `checkItem` refuses
  `CODE_FOLDERS`. On this computer, the folder is the person's own. Shaders are no such danger:
  they read only what they are given (at worst, a slow one freezes the picture).
- **A card shows a shader running**, on the item's first sprite, or a ball when it has none, its
  values the file's defaults (`editor/src/store/shaderart.ts`). A script never runs for its card:
  it is read there. **Rejected:** a picture made by the author, one more thing to make and to
  check, which can show something else than the item.
- **Taking from the store is one click from every page, and one more to add** (2026-12-15): it
  is in the switch between the editors, not in the menu, and Add asks nothing (names, colors and
  tags have one right answer each). What is wrong can be changed after, as the files are the game's.
- **Submitting is done in the editor, without an account** (2026-12-15): Submit, on the page or
  in the ⋮ of a thing, sends the files as they are, with all they need. `checkItem`
  (`server/storeformat.mjs`) is the one check, run before sending, on arrival and when the store
  is read. What was submitted is never in the store before a person approves it. What came with a
  license is not offered: it is someone else's.
  **Rejected:** asking for a GitHub account, which most who draw do not have.
- **One store, at one address in the engine** (`STORE`, `editor/src/store/submit.ts`), like
  the meeting point (`decisions/online.md`): never a setting. `--local-store` replaces it, to try
  a store, and is the only way to submit until the store online takes submissions.

- **The store online is a repo of items, built into static files** (prepared 2026-12-16,
  `E:\lucarne-store` on the user's computer, not on GitHub yet). `lucarne store` checks every
  item and writes `dist/` (`buildStore`, `server/store.mjs`): `index.json` and each item's files,
  at the same paths `--local-store` serves, so the editor reads both alike. Its GitHub workflow
  runs it on each pull request (the check) and deploys on each push to main, with Wrangler, as
  Cloudflare static assets: free and unlimited to serve, nothing that can be billed, 20,000
  files per version on the free plan. `_headers` lets any site read them (CORS). An item that
  does not pass stops the store from being deployed. `--local-store` takes an address too, to
  try a store built and served by `wrangler dev` before it is online.
  **Rejected:** R2 (a bucket to manage, and its reads are counted); GitHub Pages (an engine
  release would share its deployments, and a second Pages site needs another repo anyway);
  an API in front (a Worker on every request is what the free plan counts).
- **A store read from an address takes no submissions** until their Worker exists: the editor
  shows Submit only when the page says where to send (`lucarne-store-submit`).

**Open:**

- Its first deploy, and the repo's two Cloudflare secrets. The repo's check runs `lucarne
  store` from npm, which has it from the next release on: until then it fails, and the store is
  deployed from this computer (`lucarne store`, then `npx wrangler deploy` in its folder).
- The address holds the user's Cloudflare subdomain, their name: a custom domain would hide it,
  and could move to another account without changing the engine.
- Submissions online: a Worker route next to the static files runs `checkItem`, then opens a
  pull request on the store's repo, with a token of its own for that repo only. Merging approves.
  Nothing is stored at Cloudflare, so nothing can be billed on the Workers Free plan. Open to
  anyone, it needs limits per address and per day, as the meeting point has, and to say in the
  dialog that a pull request is public at once. On this computer, approving is moving a folder.
- Who reviews, and how an item is taken down. Someone submitting hears nothing back.
- The page reads every item as it opens: fine for tens, not for thousands.
