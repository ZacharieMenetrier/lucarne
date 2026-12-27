# Lucarne

A pixel art game engine where you draw, compose, code and play in one place.

Every sprite of a game sits on one board, at the same scale, so you can check that they look
consistent and draw on any of them directly. In the same way, every map of the game sits in
one world, at its place. Songs are notes played by recorded instruments, sound effects are
drawn, and the code is TypeScript, checked as you type and played at once.

## Start

[Download the app](https://zachariemenetrier.github.io/lucarne/) for Mac, Windows or Linux:
everything in it, nothing else to install. Or, with [Node.js](https://nodejs.org) (22 or
later), in a terminal:

```bash
npx lucarne2d dev my-game
```

and open `http://localhost:5173`. That makes the folder `my-game` (if missing) and opens the
editor on it. `npx lucarne2d@latest dev my-game` takes the newest version.

## The editor online

[The editor online](https://zachariemenetrier.github.io/lucarne/editor/) draws, makes maps, music
and sounds with nothing to install, and installs as an app that works offline. With a game's
GitHub repository set in its settings, it syncs the game's art, maps, songs and sounds with
that repository: draw on a tablet, sync, and the work is a commit, which `git pull` brings to
the computer that writes the code. The code itself is written and built with `lucarne dev`.

## On an iPad or a tablet

Lucarne runs on a computer, but you can draw on your tablet too! Sprites with a pen, maps,
songs and sounds, and play the game, even offline. Everything comes back to your computer
through GitHub.

First, your game needs to be on GitHub: push its folder from your computer. Then, once:

1. **Get a key.** On GitHub, [create a token](https://github.com/settings/personal-access-tokens/new):
   pick *Only select repositories* and your game, then *Contents: Read and write*. Copy it,
   GitHub shows it only once.
2. **Put the editor on your iPad.** Open [the editor online](https://zachariemenetrier.github.io/lucarne/editor/)
   in Safari and tap Share › Add to Home Screen (on Android: Chrome › Install app). From
   now on, open it from the Home Screen.
3. **Connect it.** Menu (top left) › **Settings** › GitHub: paste the token, type your
   repository (`you/my-game`), save.
4. **Tap sync** in the top bar. Your game is on the tablet!

Then, every day:

- **Draw, compose, play.** Everything is saved as you go, with or without a connection.
- **Tap sync** to send your work: it lands on GitHub as one commit. On your computer,
  `git pull`.
- **Code on your computer, push**, and the next sync brings it to the tablet.

Good to know: the repository needs at least one commit; a branch other than `main`, or a
game in a folder of the repository, are set in the same Settings. If the same file changed
on both sides, the editor asks which one to keep. The token stays on the tablet; **Remove
token** forgets it. More in the guide: [the editor online](docs/editor.md#the-editor-online)
and [syncing with GitHub](docs/sharing.md#syncing-with-github).

## The guide

[docs/](docs/README.md) explains how a game works and every part of the editor, one topic per
page: actors, scripts, maps, music, sounds, playing online, testing a game from a script,
building it for itch.io, Android, Windows, Mac and Linux. `lucarne dev` also copies it into each game folder, as
`lucarne/docs/`, with the engine's documented types. Open the game folder in your agent and
start with its `AGENTS.md`. It leads to the running engine's guide and API. The same browser
test interface works from an agent or a script. [Testing a game](docs/testing.md)

## How it's made

AI coding agents help write the code. A person decides what the engine does, how it is built,
and where its boundaries are.

- Every choice is recorded in [decisions/](decisions/README.md): the rule, why, and what was
  rejected, so that it is not argued again by whoever comes next, a person or an AI.
- The rules every change follows are in [AGENTS.md](AGENTS.md) and in each area's instructions,
  read before working there.
- Nearly 600 tests and the type check run after every change, and again before each release.

Lucarne itself brings no AI: no prompt box, no subscription, nothing sent to a model. A game
is plain files, so you, a script or the agent you like can work on any of them.

## Working on the engine

```bash
npm install
npm run dev -- ../my-game   # the editor on a game folder, outside this repo
npm test                    # and npm run typecheck
npm run app                 # the desktop app, from this checkout
npm run release             # a new version, committed: push it, CI tests, builds, publishes
```

Start with [AGENTS.md](AGENTS.md) for the engine's layout, rules, and preview commands.
[decisions/](decisions/README.md) records why the engine is built that way.

MIT license. Icons come from [Material Symbols](https://fonts.google.com/icons) (Google,
Apache 2.0 license).
