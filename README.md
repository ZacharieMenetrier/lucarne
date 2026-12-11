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

## The guide

[docs/](docs/README.md) explains how a game works and every part of the editor, one topic per
page: actors, scripts, maps, music, sounds, playing online, testing a game from a script,
building it for itch.io. `lucarne dev` also copies it into each game folder, as
`lucarne/docs/`, with the engine's documented types: an AI working on a game reads the guide
of the very engine it runs on.

## Working on the engine

```bash
npm install
npm run dev -- ../my-game   # the editor on a game folder, outside this repo
npm test                    # and npm run typecheck
npm run app                 # the desktop app, from this checkout
npm run release             # a new version: CI tests, builds the apps, publishes everything
```

[CLAUDE.md](CLAUDE.md) is where to start, for a person or an AI: how the engine is built, its
rules, and where everything is. [decisions/](decisions/README.md) keeps why the engine is the
way it is.

MIT license. Icons come from [Material Symbols](https://fonts.google.com/icons) (Google,
Apache 2.0 license).
