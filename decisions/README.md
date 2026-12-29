# Decisions

Why the engine is the way it is: what was decided, why, what was rejected, and what is still
open. Read the one about the area you change before proposing something it rejected; write
down a new decision here, in the file of its area, when it is made.

| File | Area |
| --- | --- |
| [platforms.md](platforms.md) | Pure 2D, with and without the server, npm, the app, releases, the site, a person and an AI at once |
| [agents.md](agents.md) | Shared agent instructions, game guidance, browser testing, `log()` |
| [search.md](search.md) | ⌘P: one list of everything in the game, and where opening something puts the view |
| [groups.md](groups.md) | Groups, a folder on disk: frames on the board and its list of everything, and the lists of maps, songs and sounds |
| [layout.md](layout.md) | Where the lists, the tools, the palette and what is selected are on the editor's pages |
| [code.md](code.md) | Folders in `actors/`, `services/` and `shaders/`, and the Code page's list of files, as VS Code's |
| [actors.md](actors.md) | What an actor draws in the editor: `preview()` and `gizmos()` |
| [ui.md](ui.md) | What the engine gives a game's UI, no engine pause |
| [input.md](input.md) | A SNES pad named by position, pointers, touch controls |
| [online.md](online.md) | Online coop by streaming, the meeting point, never billed |
| [music.md](music.md) | Recorded instruments, the Music page |
| [sound-effects.md](sound-effects.md) | Sound effects drawn with samples, the Sounds page |
| [tiles.md](tiles.md) | Tilesets, autotiles, layers, the eraser |
| [store.md](store.md) | The store: items copied into a game, its colors, names, tags, layers and maps, licenses, code |
| [frames.md](frames.md) | A sprite's frames: one animation per sprite, one frame on the board, all of them under it |
| [plugins.md](plugins.md) | Tools with a tab in the editor: what one is, where they are, what they reach |
| [drawing.md](drawing.md) | The game's screen on WebGL2, `render.ts`, shaders, game and display pixels, shadows as the game's |

A decision is short: the rule, then **Why**, then what was **Rejected** and what is **Open**,
each only when there is something to say. When a decision changes, rewrite it; git keeps the
old one.
