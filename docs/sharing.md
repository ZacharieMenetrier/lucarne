# Building and syncing

In the menu, with `lucarne dev`, open **Build** and select a platform. **Web** makes
`build/<folder>.zip` (`build/my-game.zip`), **Android** makes `build/<folder>.apk` and
**Windows** makes `build/<folder>.exe`.
The editor builds one platform at a time. Each plays the game and nothing else. A build replaces the one before
of its kind (after asking), and **Show the file** shows the selected platform’s build in its folder. `build/`
keeps itself out of git (its own `.gitignore`). A build reads the game folder as Play
does, after saving what the editor has not saved yet, and is refused while the code does not
build or has type errors.

## On the web

On itch.io, create a project of kind **HTML**, upload the zip and tick **This file will be
played in the browser**. In the embed options, set the viewport the Build page gives (the game
times the largest whole number that fits itch's column) and tick the fullscreen button.

The zip holds `index.html` and `assets/` (the player: the engine and its instruments), then
`game/`: the game's files as they are in the folder (`game.json`, `palette.json`, `game.js`
and the editor's folders; not `board.json`, not the sources) and `game/files.json`, which lists
them. The page fills its window with the game, scaled by whole numbers with black bars, as Play
does, and nothing more: the game starts at once (its sound with the first key or touch, as the
browser wants), it waits while its page is out of sight, each launch has a fresh seed, saves are kept in that browser, and there is no
`window.lucarne`. Online play goes through the engine's meeting point, as in the editor: a
build plays with other copies of it, and with the editor holding the same game. It is served over HTTP (itch.io, any static host): opened from the
disk (`file://`), the browser refuses to read its files.

## On Android

`build/<folder>.apk` is an app for phones and tablets with Android 8 or later: the same files as
the web build, played full screen, with or without a connection. There is nothing to install to
make it. Send it to the phone, open it there, and let the app it is opened from install unknown
apps when Android asks. A phone has no keys: the game needs touch controls of its own
([Input](input.md)).

- **Its name** is the game folder's, and its id is made from it: `my-game` is `lucarne.my_game`.
  A folder renamed is another app, installed next to the first.
- **Its icon** is the first frame of the sprite named `icon`, on black, when the game has one;
  otherwise Lucarne's logo. A square sprite fills it; many phones cut its corners round. The
  tab shows it: **Draw** makes the sprite (32 × 32) and opens it on the Pixels page, **Edit**
  opens it there.
- **The phone is held** upright when the game's screen is taller than wide, sideways otherwise.
- **A new build** installs over the one before, and keeps its saves.

Android takes an update only when it is signed with the same key as the app it replaces. The
first build makes the game's key, outside its folder so that it never goes to GitHub:
`.lucarne/android/<id>.pem` in your own folder (`~` on a Mac or Linux, `C:\Users\you` on Windows).
Keep a copy of it, and tell nobody: without it, or from another computer that does not have it,
a new build only installs once the old app is removed, and its saves with it. Google Play takes
new apps in another format (AAB), which Lucarne does not make.

## On Windows

`build/<folder>.exe` is a program for Windows 10 and 11: the same files as the web build, played
in a window, with or without a connection. It is one file, with nothing to install, to make it
or to play it: it plays in Edge's WebView2, which comes with Windows. Send it, or upload it to
itch.io as a Windows download.

- **Its window** opens as large as the screen allows at a whole number of pixels per game
  pixel. **F11** or **Alt+Enter** fills the screen, as does the game's own full screen.
- **Its name** is the game folder's, in its title bar and where Windows names programs.
- **Its icon** is the first frame of the sprite named `icon`, when the game has one; otherwise
  Lucarne's logo. The tab shows it, as the Android tab does: the same sprite is both apps'
  icon.
- **Its saves** are kept for that computer's user, in `%LOCALAPPDATA%\<id>` (`lucarne.my_game`):
  a new build keeps them. A renamed folder is another game, with saves of its own.

The program is not signed: the first time it is opened, Windows says it protected the PC from
an unrecognized app. Choose **More info**, then **Run anyway**. Signing it takes a certificate
bought each year, which Lucarne does not ask for.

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
