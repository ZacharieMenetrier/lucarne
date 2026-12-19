# The store

Prototyped 2026-12-15, with a store on this computer (`lucarne dev --local-store <folder>`).
Online since 2026-12-16: the store's repo is `lillaiwazz/lucarne-store` on GitHub (its
maintainers: the user and Zacharie), served at `https://lucarne-store.sebastiannolemo.workers.dev`,
on the user's Cloudflare account. Every editor shows it, and submits to it.

- **An item is a small game folder**, `items/<name>/`, its files at their usual places
  (`sprites/`, `actors/`, `game.json` for its tags, its layers and its tile size), plus `item.json`: its title, its author,
  its description (one sentence, searched with the rest) and its license. Nothing lists its
  files: they are found, as in a game.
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
- **Scripts come from the store's maintainers only** (2026-12-17, the user's choice). A game's
  code runs in the editor's own page, next to the GitHub token, on the World page as in Play: an
  actor added is run without Play being pressed. `server/rules.mjs` catches mistakes, not
  attacks, and a review after the fact comes too late. So `/submit` (and Submit in the editor)
  refuses `CODE_FOLDERS`, while `lucarne store` builds items with scripts like the others: the
  only way one reaches the repo is a maintainer's push, so whoever writes the store's scripts is
  someone with the keys already. **Rejected:** scripts from anyone, looked at after (the token of
  whoever adds one first is the stranger's); waiting for game code to run in an origin of its
  own, which is still the way to take strangers' scripts one day. On this computer, the folder is the person's own. Shaders are no such danger:
  they read only what they are given (at worst, a slow one freezes the picture).
- **Online, an item comes without its scripts** (2026-12-17, the user's choice). The editor
  online syncs no code with GitHub and builds none, so the scripts would go nowhere; the rest of
  the item (its art, maps, songs, sounds) is fitted as any item's, its names numbered when taken,
  and the message says the scripts stayed behind. An item that is only scripts is refused there.
  So one item serves both: no art-only copy of a pack with scripts. **Rejected:** refusing such
  items online (half the store out of reach of a tablet); an art-only twin of each.
- **A card shows a shader running**, on the item's first sprite, or a ball when it has none, its
  values the file's defaults (`editor/src/store/shaderart.ts`). A script never runs for its card:
  it is read there. **Rejected:** a picture made by the author in place of what the item holds, one
  more thing to make and to check, which can show something else than the item.
- **An item may come with a thumbnail, for a card with nothing to draw** (2026-12-19, Zacharie's
  idea): sounds, songs and scripts made cards with only a row of buttons. `thumbnail.png`, 64 × 64,
  shows there at twice its size, and only there: art, maps, fonts and shaders are shown as they
  are, playing. It is the store's, not the game's, so it is never downloaded, and the index says
  `thumbnail: true` beside `files` rather than in it: an editor leaves out an item with a file it
  does not know, so in `files` it would have emptied the store of every editor before this one.
  **Rejected:** asking for one in Submit, one more thing to make.
- **A card's pictures are one row, which drifts** (2026-12-17, the user's choice): a pack of
  fourteen sprites made a card several times taller than the others. Its pictures (maps, art,
  shaders) are one line, as long as it needs, no taller than 96 pixels, the art as drawn another
  and its buttons a third; longer than the card, a line moves slowly from end to end by itself,
  waiting at each, and stands still under the pointer or a finger, to scroll by hand. So every
  card is the same height (the user's choice too), its pictures' room fixed before its item is
  read, the rows of the grid as tall as the tallest. A font writes a line, large enough to read,
  before its sheet. **Rejected:** a grid cut to a few pictures with "+ 10 more", which hides
  what a pack holds; a scrollbar, which says little at that size.
- **A card pressed opens its details** (2026-12-18, the user's choice): a dialog with what the
  card says and all the item holds, larger, at a whole scale (pixel art stays sharp), under the
  kind of each, each with its name, its sounds to hear and its code to read, then Download and
  Close. A picture pressed there opens larger still, playing. The card is pressed anywhere but on
  its buttons and links (its title is the one for the keyboard), its pictures too: they opened
  large before, which the details now do with all of them at once.
- **It is called Community, and is in the menu** (2026-12-16, the user's choice), between Build
  and Settings: the switch in the top bar holds the editors only. It was Store, at the end of
  that switch. The code, the CLI (`lucarne store`, `--local-store`) and these decisions still
  say store.
- **It opens on Home, and Assets has every item** (2026-12-16, the user's choice): Home is, top
  to bottom, what is new in Lucarne beside where to talk of it (the latest release, the Discord),
  what is new to take (the newest assets), then the releases before and who makes the most. So
  the page is a place to come back to, not only a shop. The Discord is a link, not Discord's own
  widget, which would load their page into the editor.
- **The news are Lucarne's releases, read from GitHub** (2026-12-16, the user's choice): news
  nobody writes, there whenever a version is released, each with the titles of the commits it
  brought (the release notes are only a link). The store's Worker reads them (GET /news,
  storenews.mjs) and Cloudflare keeps them an hour: GitHub is asked once an hour for every
  editor, and an editor asks only the store. **Rejected:** news written as files of the store's
  repo, which someone must remember to write; Discord's announcements, which need a bot and its
  token; the store's own activity, which Newest assets already shows.
- **Adding asks nothing** (2026-12-15): names, colors and tags have one right answer each. What
  is wrong can be changed after, as the files are the game's.
- **After Download, the toast shows what came, and takes it back** (2026-12-16): Show opens the page
  of the first there is of a map, art, a song, a sound or code; Undo deletes what was written
  and puts back the settings, unless any of it was changed since (that would be lost). Both
  last as long as the toast: Undo is to try an item, not a history of the game.
  **Rejected:** a dialog asking first, one more click for every Download; a list of what was added,
  kept somewhere, one more file in every game.
- **The button is Download, on every card, every time** (2026-12-16, the user's choice): taken
  again, an item is a copy (slime2), for whoever wants one. **Rejected:** a mark on the cards of
  what the game has (by the first line of its licenses), with Remove in place of Add: one more
  thing on every card, and Remove deleted copies the person had changed.
- **Newest first, by the store's git history** (2026-12-16): the first commit of an item's folder
  is when it came, a date nobody writes or gets wrong; what git does not have yet (just taken)
  is before all. The repo's workflow fetches the whole history for it. **Rejected:** a date in
  item.json, which a pull request can leave out or make up.
- **A card reads its item when it comes near the screen** (2026-12-16): a store of hundreds
  opens at once, and reads only what is looked at.
- **Submitting is done in the editor, without an account** (2026-12-15): Submit, on the page or
  in the ⋮ of a thing, sends the files as they are, with all they need. `checkItem`
  (`server/storeformat.mjs`) is the one check, run before sending, on arrival and when the store
  is read. What came with a license is not offered: it is someone else's.
  **Rejected:** asking for a GitHub account, which most who draw do not have.
- **What is submitted is in the store at once, and looked at after** (2026-12-16, the user's
  choice). The store's program (`server/storeworker.mjs`, a Worker next to its static files)
  checks it and commits it to the repo's main, whose workflow deploys it: a minute or two. Each
  submission opens an issue, "In the store: <title>" (`server/storesubmit.mjs`): a maintainer closes it when the item is
  fine, deletes the item's folder when it is not. A store on this computer does the same: an item
  submitted is in `items/` at once. **Why:** someone who submits sees it in the store, and
  nobody has to approve before it is useful. **Rejected:** a pull request to approve first
  (tried, 2026-12-16), which leaves things waiting on a person.
  What keeps a stranger from doing much before someone looks: one submission a minute per
  address (a rate limit binding), none while 30 issues are open (`MAX_UNREVIEWED`: the backlog is
  the limit, without storage), no scripts, and `checkItem`. On the Workers Free plan it makes 50
  requests to GitHub at most, one per picture or recording: 30 of them at most online
  (`MAX_BINARY`). Its token is a maintainer's, fine-grained, for the store's repo only (contents
  and issues): it commits as that maintainer, whose admin role bypasses the rule that main takes
  only reviewed pull requests. Nothing is stored at Cloudflare, so nothing can be billed.
  **Rejected:** a pull request opened by a bot of its own (a GitHub App: more to set up, for an
  approval no longer wanted).
- **One store, at one address in the engine** (`STORE`, `editor/src/store/submit.ts`), like
  the meeting point (`decisions/online.md`): never a setting. Submitting goes to the store's own
  address (`/submit`): `--local-store` replaces both, to try a store.

- **The store online is a repo of items, built into static files** (2026-12-16). `lucarne store`
  checks every item and writes `dist/` (`buildStore`, `server/store.mjs`): `index.json` and each
  item's files,
  at the same paths `--local-store` serves, so the editor reads both alike. Its GitHub workflow
  runs it on each pull request (the check) and deploys on each push to main, with Wrangler, as
  Cloudflare static assets: free and unlimited to serve, nothing that can be billed, 20,000
  files per version on the free plan. `_headers` lets any site read them (CORS). An item that
  does not pass stops the store from being deployed. `--local-store` takes an address too, to
  try a store built and served by `wrangler dev` before it is online. It also writes `worker/`,
  the store's program with the files of the engine it imports, so that the store deploys the
  engine's check with its items: only `/submit` runs it.
  **Rejected:** R2 (a bucket to manage, and its reads are counted); GitHub Pages (an engine
  release would share its deployments, and a second Pages site needs another repo anyway);
  an API in front (a Worker on every request is what the free plan counts).

- **Games made with Lucarne have a tab of their own, Games** (2026-12-17, the user's choice),
  after Assets: each a picture and Play, a link to where it is played. A game is two files of the
  store's `games/`, `<name>.json` (title, author, a sentence, its address) and `<name>.png`, checked
  by `checkGame` and built into the index with the items. It is not a folder: a game is played
  elsewhere, and nothing of it is downloaded.
  - **The store's maintainers add them, in its repo** (the user's choice): there is no Submit
    for a game. **Rejected:** submitting one from the editor, as an item is: more to build, for
    what a maintainer adds in a minute when someone shows their game on the Discord.
  - **Only sites made for games** (`GAME_SITES`: itch.io, Newgrounds, Game Jolt, Steam, GitHub
    Pages), over https: a link is on every editor before anyone looks at a pull request, so it
    leads nowhere else. **Rejected:** any https address.
  - **A picture the maker gives** (the user's choice), shown whole and sharp at any size.
    **Rejected:** none, a page of text; the site's own picture, which the editor would read
    from another site, or a Worker fetch, for every game.

**Open:**

- The repo's workflow runs `lucarne store` from this repo's `asset-store` branch on GitHub: once
  a release puts it on npm, it runs `npx lucarne2d@latest store` again.
- The address holds the user's Cloudflare subdomain, their name: a custom domain would hide it,
  and could move to another account without changing the engine.
- Someone whose item is taken out hears nothing back. A large submission may pass the Free
  plan's 10 ms of CPU, and fail: none has yet.
