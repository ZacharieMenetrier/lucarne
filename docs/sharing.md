# Building and syncing

In the menu, with `lucarne dev`, open **Build** and select a platform. **Web** makes
`build/<folder>.zip` (`build/my-game.zip`). **Android** makes `build/<folder>.apk` for a phone
and `build/<folder>.aab` for Google Play. **Windows** makes `build/<folder>.exe`,
**Mac** `build/<folder>.app.zip`, and **Linux** `build/<folder>.sh`, which a Steam Deck plays.

The editor builds one platform at a time. A build asks before replacing that platform's
existing files. **Show the file** opens the selected platform's build in its folder. The
`build/` folder has its own `.gitignore`. A build saves pending editor changes and reads
the game folder as Play does. It requires the game's code to build and pass the type check.

## On the web

On itch.io, create a project of kind **HTML**, upload the zip and tick **This file will be
played in the browser**. In the embed options, set the viewport the Build page gives (the game
times the largest whole number that fits itch's column) and tick the fullscreen button.

The zip holds `index.html` and `assets/` (the player: the engine and its instruments), then
`game/`: the game's files as they are in the folder (`game.json`, `palette.json`, `texts.json`, `game.js`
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
a new build only installs once the old app is removed, and its saves with it.

## On Google Play

`build/<folder>.aab` is the same app in the format Google Play takes: the `.apk` is refused
there, and no phone installs the `.aab`. In the [Play Console](https://play.google.com/console),
create the app, then a release under **Test and release**, and upload the file. The Console asks
for the rest itself: the account, the testers, the texts and pictures of the store's page.

- **Its id** is the app's for good from the first upload, and no two apps in the store share one.
  If it is taken, give the game folder another name; after that upload, never rename it.
- **An update** is a new build, uploaded as a new release. Its version is the time it was built,
  so it is always above the last.
- **Its key** is the same as the `.apk`'s, and says who uploads. If it is lost, the owner of the
  account asks for another in the Console.
- **What players install** is signed by Google with a key of its own. The app from the store and
  the one from the `.apk` therefore do not replace each other: remove one to install the other.

## On Windows

`build/<folder>.exe` is a single file for x64 Windows 10 and 11. It plays the web build in a
window, with or without a connection. Building it requires no extra tools. The EXE includes its C
runtime and uses Microsoft's WebView2, which is already installed on Windows 11 and most
Windows 10 PCs. If WebView2 is missing, the player gives a link to install it. Send the EXE or
upload it to itch.io as a Windows download.

- **Its window** uses the same game resolution as the web build and opens at a whole number of
  pixels per game pixel. **F11** or **Alt+Enter** fills the screen, as does the game's own full screen.
- **Its name** is the game folder's, in its title bar and where Windows names programs.
- **Its icon** is the first frame of the sprite named `icon`, when the game has one; otherwise
  Lucarne's logo. The tab shows it, as the Android tab does: the same sprite is both apps'
  icon.
- **Its saves** are kept for that computer's user, in `%LOCALAPPDATA%\<id>` (`lucarne.my_game`):
  a new build keeps them. A renamed folder is another game, with saves of its own.

The program is not signed: the first time it is opened, Windows says it protected the PC from
an unrecognized app. Choose **More info**, then **Run anyway**. Signing it takes a certificate
bought each year, which Lucarne does not ask for.

## On a Mac

`build/<folder>.app.zip` holds an app for macOS 13.3 or later, on Apple Silicon and Intel. It plays
the web build in a window, with or without a connection. Building it requires no extra tools, and
no Mac. The app uses the WebKit that comes with macOS, so it stays small. Send the zip or upload it
to itch.io as a macOS download. Opened, it gives the app, `<folder>.app`.

- **Its window** opens at a whole number of pixels per game pixel. The green button or **⌃⌘F** fills
  the screen, as does the game's own full screen.
- **Its name** is the game folder's, in its title bar, the menu bar and the Dock.
- **Its icon** is the first frame of the sprite named `icon`, on black in a Mac's rounded tile, when the
  game has one; otherwise Lucarne's logo.
- **Its saves** are kept for that Mac's user, in `~/Library/WebKit/<id>`. The id is the other apps',
  with `-` for `_` (`lucarne.my-game`): a new build keeps them. A renamed folder is another game, with
  saves of its own.

Apple does not know the app: the first time it is opened, macOS says it could not verify it. In
**System Settings › Privacy & Security**, choose **Open Anyway**. Avoiding it takes a paid Apple
developer account, which Lucarne does not ask for. Playing online, macOS may ask whether the game may
find devices on the local network: allow it to play with someone on the same network.

## On Linux

`build/<folder>.sh` is a single file for x64 Linux, with nothing to install: it plays the web build
in a window, with or without a connection. It brings its own browser (Electron), so it is about
120 MB. The first Linux build on a computer downloads that player and keeps it in
`.lucarne/linux/` in your own folder; the next builds need no connection.

Send the file, or upload it to itch.io as a Linux download. A file from another computer may not
run yet: in its **Properties**, under **Permissions**, let it run as a program (or
`chmod +x my-game.sh`). Then open it.

- **The first time** a game opens, it unpacks its player into `~/.local/share/lucarne/`, which
  takes a few seconds and about 280 MB. Games built with the same version of Lucarne share it.
- **Its window** opens at a whole number of pixels per game pixel. **F11** or **Alt+Enter** fills
  the screen, as does the game's own full screen.
- **Its name** is the game folder's, and its **icon** the sprite named `icon`, as on Windows.
- **Its saves** are kept in `~/.local/share/<id>` (`lucarne.my_game`): a new build keeps them. A
  renamed folder is another game, with saves of its own.

## On a Steam Deck

The Linux build plays on it as it is, without Proton. The Windows one does not: it needs WebView2,
which Proton does not have.

1. In Desktop Mode, copy `build/<folder>.sh` to the Deck and let it run as a program, as above.
2. In Steam, choose **Add a Non-Steam Game to My Library**, then **Browse**, show all files, and
   pick it. (**Add to Steam**, in the file manager, may say the file's type is not supported.)
3. Back in Game Mode, it is in the library under **Non-Steam**, and fills the screen. The Deck's
   buttons are a gamepad's ([Input](input.md)).

## Syncing with GitHub

In the menu (top left), **Settings** takes a GitHub token, the game's repository
(`owner/name`), a branch and, if the game is not at the root, its folder in the repository.
Use a fine-grained token limited to that repository, with **Contents: Read and write**.
The token stays in the browser, on that device only.

When the editor works from the browser's storage, a sync button shows in the top bar.
It compares `game.json`, `palette.json`, `board.json`, `texts.json`, `sprites/*`, `tiles/*`,
`fonts/*`, `maps/*`, `songs/*`, `sounds/*` (their groups' folders too) and `instruments/*` on the device, on GitHub, and
as they were at the last sync: changes on one side follow that side, changes sent to
GitHub go out as one commit. A file (or sprite) changed on both sides is a conflict: the
editor asks which version to keep. With `lucarne dev`, use git in the game folder.

A sync costs few of the requests GitHub allows in an hour: the text files come by the
hundred, and what is sent is one request. Images and recordings come one request each,
only the ones that changed, so a first sync of a game of more than about 4,900 of them
stops at GitHub's limit: it says when to sync again, and goes on where it stopped.
