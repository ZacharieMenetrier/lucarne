# Building and syncing

## Building for the web

In the menu, with `lucarne dev`, **Build** makes the game's web build: `build/<folder>.zip` in the game
folder (`build/my-game.zip`), a page that plays the game and nothing else. Each build replaces
the one before (after asking), and **Show the file** shows it in its folder. `build/` keeps itself out of git (its own
`.gitignore`). A build reads the game folder as Play
does, after saving what the editor has not saved yet, and is refused while the code does not
build or has type errors.

On itch.io, create a project of kind **HTML**, upload the zip and tick **This file will be
played in the browser**. In the embed options, set the viewport the Build page gives (the game
times the largest whole number that fits itch's column) and tick the fullscreen button.

The zip holds `index.html` and `assets/` (the player: the engine and its instruments), then
`game/`: the game's files as they are in the folder (`game.json`, `palette.json`, `game.js`
and the editor's folders; not `board.json`, not the sources) and `game/files.json`, which lists
them. The page fills its window with the game, scaled by whole numbers with black bars, as Play
does, and nothing more: the game starts at once (its sound with the first key or touch, as the
browser wants), each launch has a fresh seed, saves are kept in that browser, and there is no
`window.lucarne`. Online play goes through the engine's meeting point, as in the editor: a
build plays with other copies of it, and with the editor holding the same game. It is served over HTTP (itch.io, any static host): opened from the
disk (`file://`), the browser refuses to read its files.

## Syncing with GitHub

In the menu (top left), **Settings** takes a GitHub token, the game's repository
(`owner/name`), a branch and, if the game is not at the root, its folder in the repository.
Use a fine-grained token limited to that repository, with **Contents: Read and write**.
The token stays in the browser, on that device only.

When the editor works from the browser's storage, a sync button shows in the top bar.
It compares `game.json`, `palette.json`, `board.json`, `sprites/*`, `tiles/*`, `maps/*`,
`fonts/*`, `instruments/*`, `songs/*` and `sounds/*` on the device, on GitHub, and
as they were at the last sync: changes on one side follow that side, changes sent to
GitHub go out as one commit. A file (or sprite) changed on both sides is a conflict: the
editor asks which version to keep. With `lucarne dev`, use git in the game folder.

A sync costs few of the requests GitHub allows in an hour: the text files come by the
hundred, and what is sent is one request. Images and recordings come one request each,
only the ones that changed, so a first sync of a game of more than about 4,900 of them
stops at GitHub's limit: it says when to sync again, and goes on where it stopped.
