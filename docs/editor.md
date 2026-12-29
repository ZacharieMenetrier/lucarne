# The editor

## Running the editor

**The app.** [Lucarne's website](https://zachariemenetrier.github.io/lucarne/) has it for
Mac (Apple Silicon), Windows and Linux: everything in it, nothing else to install. It is not
signed by Apple or Microsoft, so the system warns the first time: on a Mac, open System
Settings › Privacy & Security, then Open Anyway; on Windows, More info, then Run anyway.

The app opens on its games: those of the `Lucarne Games` folder in Documents, where **New
game** (⌘N) makes one (**Change…** makes it in another folder), and those opened from
elsewhere (**Open folder…**), the last opened first. Clicking one opens the editor on it;
File › Games (⇧⌘H) comes back, File › Open Game… (⌘O) opens another. One game is open at a
time, at `http://localhost:5172`. When a new version is out, the games page says so:
**Update** downloads it and restarts (on a Mac, the old app goes to the Trash; run the app
from Applications, or it cannot replace itself).

**With Node.js.** Install [Node.js](https://nodejs.org) (22 or later), then, in a terminal:

```bash
npx lucarne2d dev my-game
```

and open `http://localhost:5173`. That makes the folder `my-game` (if missing) and opens
the editor on it; `npx lucarne2d dev` alone opens the current folder. npx keeps the version
it downloaded first: `npx lucarne2d@latest dev my-game` takes the newest. Stop the editor
with Ctrl+C in the terminal.

A game is its own folder (and its own repo), never inside the engine's. `lucarne dev`, like
the app, is reachable from this computer only. The app and `lucarne dev` run side by side:
the app's port is 5172, `lucarne dev`'s 5173.

A browser that installs web apps can install the editor from `localhost:5173`: start
`lucarne dev`, then open that app. The port stays 5173 (it never drifts to
another one), so the app always finds the server.

Other apps can change the game folder while the editor is open: an AI, git, the editor in
another window. The editor shows their changes as they come, and never writes over a change
it has not seen. When one comes in while you edit that same file, the file on disk wins: the
editor shows it, says so, and Undo (⌘Z) brings your change back.

## The editor online

[The editor online](https://zachariemenetrier.github.io/lucarne/editor/) is the same editor
without the local server: Pixels, World, Music, Sounds and Texts. Installed as an app (the
browser's Install or Add to Home Screen), it works offline, on a tablet as on a computer.
With the game's repository in **Settings**, it syncs with GitHub
([Syncing with GitHub](sharing.md#syncing-with-github)): draw sprites and maps on a tablet
with a pen, sync, and they are a commit on the game's branch; `git pull` brings them to the
computer where the code is written with `lucarne dev`, and a sync brings that computer's
changes back. It has no Code page and no Build: the code is `lucarne dev`'s.

It saves to the browser's private file system (OPFS), which needs HTTPS or localhost; with
`lucarne dev`, add `?storage=opfs` to the URL to force that mode.

## The pages

The switch at the left of the top bar goes between the editors, in the order a game is
made: **Pixels** (sprites, tilesets and fonts on one board: [Drawing](drawing.md), the
controls below), **World** (every map at its place: [The World page](world.md)), **Music**
([Music](music.md)), **Sounds** ([Sounds and volume](sounds.md)), **Texts** ([Texts](texts.md)) and, with `lucarne dev`, **Code**
([The Code page](#the-code-page)). **Play** runs the game ([Playing a game](game.md)); the menu
holds **Community** ([below](#the-community-page)), **Settings** (`game.json`, the layers, the
collision matrix, GitHub) and, with `lucarne dev`, **Build** ([Building and syncing](sharing.md))
and **Plugins** ([Plugins](plugins.md)): tools with a tab of their own, after Code.

The list on the left of a page and the panel on its right are resized by dragging their inner
edge. The browser remembers both widths, the same on every page.

### Maps, songs and sounds

The World page lists its maps on the left, in its Maps mode, the Music page its songs and the
Sounds page its sounds there too, as the Pixels page lists the sprites, and as [the Code page](#the-code-page) lists the files:

- Over the list, the **+** makes a map, a song or a sound in the group selected, or a **New Group**
  (beside the search of the game). The name is typed in the list (a sound's in a dialog, with what it starts from);
  `caves/entrance` makes `entrance` in the group `caves`. Enter accepts a name, Escape gives up.
- A click shows a map, opens a song, opens and plays a sound. ⌘ or Ctrl + click selects more rows
  one by one, ⇧ + click all of them up to there.
- Drag what is selected onto a group to put it there, and onto the rows in no group, or under
  them, to take it out.
- A right click, or a row's ⋮, has the rest: Rename, Duplicate, Delete, and for a group
  **Ungroup** too, which keeps what it holds; deleting a group deletes it all, after asking.
- After a click in the list, ↑ and ↓ show the next one, ← and → close and open a group (or a map),
  F2 (Enter on a Mac) renames and ⌘⌫ (Delete) deletes what is selected. The page keeps its own
  keys: Space plays, ⌘Z undoes what was drawn or written, not what was done in the list.

A group is a folder of the game (`maps/caves/entrance.json`), one level deep, and changes nothing
in it: the map is still `entrance`, so two maps in two groups cannot have the same name. An empty
group is only in this browser until something is in it.

## Searching the game

**⌘P**, on any page, searches everything in the game: sprites, tilesets, fonts, maps, songs,
sounds, the game's own instruments, its texts and, with `lucarne dev`, its code and shaders. Each
result shows a small picture of itself: an actor's `preview()`, a song's notes, a sound's
drawing, the first lines of a file.

- Type words of its name, in any order (`yellow tree` finds `city-tree-yellow`), or its kind
  (`map`, `chest sound`). A text is found by what it says too, in any language. When nothing matches, one letter wrong in a word is forgiven.
- ↑ and ↓ choose, Enter or a click opens it on its page, Esc closes.
- With nothing typed, what you opened last comes first: ⌘P then Enter goes back to it.

A sprite, a tileset, a font or a map opens in the middle of the view, at a zoom to work on it,
from the search as from the list of its page.

## The Community page

**Community**, in the menu, is the store online, the same for every game.
`lucarne dev my-game --local-store <folder>` shows a store in a folder of this computer
instead, to try an item. It opens on **Home**: what is new in Lucarne (its latest release, read
from GitHub) beside the Discord, the newest assets and games, then the releases before and the
top makers (press one to see what they made). **Games** lists games made with Lucarne. Press a
game's cover or title to open it on itch.io, Newgrounds, Game Jolt, Steam or GitHub Pages. Search
by title, description, author or site.

**Assets** lists sprites, tilesets, maps, fonts, music, sounds, shaders, scripts (actors, services
and `code/`) and packs of these. Each card shows a square thumbnail, the title, a short description
and the author. Press the cover or title to open the details, where you can enlarge pictures,
play audio and see its duration, read code and check the license before you download. The newest
assets and games come first. You can also sort oldest first or by name either way. Search assets
by title, description, author or file name, or filter by kind, packs or author.

**Download** copies the item into the game, ready to use and to change:

- Its art takes the game's palette, its tags and its layers join the game's by name, its maps go
  right of the game's on the World page. Nothing of the game is overwritten.
- A name already taken gets a number (`slime2`). An item with scripts keeps its names, which its
  code uses: when the game has one of them already, the item is not added, and the message says
  which.
- A shader or a script does nothing until the game uses it: place the actor on a map, or draw
  with `shader('shine')`. Scripts need `lucarne dev`, which builds the code: the editor online
  adds the rest of the item (its art, maps, songs and sounds), without its scripts, and an item
  that is only scripts not at all: its details say so.
- An item with tiles or maps fits a game of the same tile size only.

Once downloaded, **Show** in the message at the bottom opens what came (its map on the World
page, its art on the Draw page, its song, its sound, its code), and **Undo** takes it all out
again, unless something of it was changed since. Downloaded again, an item is a copy (`slime2`).

Keep the license that comes with each file. It goes alongside art and text documents
(`sprites/slime.license.txt`, `code/story.license.txt`) and at the top of scripts and shaders.
Submit uses it to recognize what came from the store.

On the Community page, open **Assets** and choose **Submit your own…** to share things you made.
Enter a title, a short description and an author, search for what to include, and choose a
license (CC0 lets anyone use it, and CC BY requires credit). A map brings its tilesets and
sprites, and a song or a sound brings its instruments. The picker offers things you made that can be
submitted. Scripts, their text documents, and maps with actors go through the store's
maintainers, who add them in its repository.

The online store accepts up to 30 pictures and recordings per submission. Submissions appear
within a minute or two, and maintainers review them after they appear. In a store on this
computer, the submission appears in `items/` immediately. Delete that folder to remove it.

An item is a small game folder in the store's `items/`, with its `item.json`:

```
my-store/items/slime/
  item.json           { "title": "Slime", "author": "Ana", "description": "A slime that hops toward the player.",
                        "license": "CC0-1.0" }   or "CC-BY-4.0"
  thumbnail.png       optional 64 × 64 pixel cover, 32 KB at most
  actors/slime.ts
  sprites/slime.png, slime.json
  sounds/slime-hop.json
  game.json           its tags, its layers and its tile size
```

To give an asset a cover, commit `thumbnail.png` beside `item.json` in the store repository. The
editor scales it up for the card and shows a muted placeholder when a cover is missing. The
thumbnail stays in the store when you download the asset.

A game is two files of the store's `games/`, added there by its maintainers (it is not
submitted): what it is and where it is played, an https address on one of those sites, and a
picture of it, a PNG of 2048 × 2048 and 1 MB at most:

```
my-store/games/
  rally.json          { "title": "Rally", "author": "Ana", "description": "A race around a lake.",
                        "url": "https://ana.itch.io/rally" }
  rally.png
```

`lucarne store my-store` checks every item and game and writes the store as plain files into
`my-store/dist/`, what is put online: an item or a game that does not pass stops it, saying why. The
newest come first, by their first commit (a store is a git repository; one
not committed yet comes before all). Served
at an address (`npx wrangler dev --port 8787` in the store's folder), `--local-store
http://localhost:8787` reads it as the editor will online, without Submit.

`lucarne dev my-store/items/slime` opens it in the editor, to draw it. It comes with everything
it uses: a script imports only `lucarne` and files of the item. `services/game.ts`, `render.ts`
and the base shaders are each game's own, and never in an item.

## Controls

| Action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Pencil, eraser, fill, eyedropper | B, E, G, I | toolbar |
| Brush size of the pencil and of the eraser (1 to 4, each its own) | [ and ] | tool options |
| Symmetry, for the pencil and the eraser | Y | tool options |
| The pencil puts down the color, or shades darker or lighter | D: shading or the color again; ⌥ while drawing: shading the other way | tool options |
| Line, rectangle, ellipse | L, R, C; ⇧R, ⇧C filled (⇧ while dragging: snap angle, square, circle) | toolbar; outline or filled in the tool options |
| The frame before, after (⇧: moves the frame there) | , and . | under the board |
| Play or pause the animation, on the board | Enter | under the board |
| Onion skin | N | under the board |
| Origin, on a sprite (its top left until moved): click a pixel | O | its card |
| A box, chosen in its card's Boxes: on a sprite, drag to draw it on the frame shown; on a tileset, click a tile to cover it, drag to draw part of it; click in a box to take it off | | its card |
| A layer, chosen in a tileset's card: click a tile to put it on that layer, drag to do the same to every tile crossed (an autotile is on one, all of its tiles: its card's Layer) | U | its card |
| Select | M; drag inside to move, ⌥ + drag to copy | selection bar |
| Delete the sprites selected in the list (no pixels selected) | Delete | a row's menu |
| Move a sprite on the board | V, then drag it | same |
| Move a group, with all it holds; draw a new one | V, then drag its name or where it is empty; drag on the empty board | same |
| Zoom in on a sprite | double-click its name (or the sprite, with V) | double tap |
| Palette colors 1 to 9 | 1 … 9 | |
| Undo / redo | ⌘Z / ⇧⌘Z | two- / three-finger tap |
| Copy, cut, paste, select all | ⌘C, ⌘X, ⌘V, ⌘A | selection bar |
| Flip, rotate 90° clockwise | ⇧H, ⇧V, ⇧T (selection or whole image; a turned selection keeps its center, and floats until Done if it sticks out) | selection bar |
| Link the copies of the selection (below); Done ends it | F; Esc | Copies, in the selection bar |
| Zoom | trackpad pinch, ⌥ + wheel, + / −, or the slider of the magnifying glass at the bottom left of the canvas | two-finger pinch, or the slider |
| Pan | wheel, space + drag, middle button | two-finger drag |
| Grid | # | button at the bottom left of the canvas |
| Board color, saved with the game | swatch at the bottom left of the canvas | same |

Transparent pixels show the board color under a faint checkerboard, so they never pass for
pixels painted in that color; see-through pixels are drawn as saved, the checkerboard over
them too.

With a pen, only the pen draws: fingers and the palm leave no marks.

**The palette**'s pencil opens its dialog: click a color to change it (and, with its switch,
in every image) or to pick its shadow ([Drawing](drawing.md)), fill a free slot, add or
remove rows of 8. A swatch shows its color's shadow as a band along its bottom. Its ⋮ menu changes the whole palette. **Import from Lospec…** replaces it
with a palette from Lospec, and **Use image colors…** with every color your sprites, tilesets
and fonts are drawn in, from the darkest to the lightest, the see-through ones last; a color
that was already there keeps its shadow. **Simplify…**, for a palette of more than 8 colors,
keeps fewer of them (8 at least): each color removed turns into the closest one kept, in every
sprite, tileset and font. The closest colors go first, twins before all, and of two as close,
the one fewer pixels are drawn in (a color no image uses is the cheapest to lose); only the
palette's own colors are kept, never a mix of two, so a highlight far from the others stays.
The dialog shows the palette left before anything changes. Past 32 colors, the warning under
the palette opens it too. **Regenerate shadows…** gives every color the automatic shadow again
([Drawing](drawing.md#shadows)), from the palette as it is now, over those you picked. Every
change of the palette is one step of undo, with the pixels it changed: ⌘Z brings back the
palette and the images together.

**Tool options**, beside the tools at the top left of the canvas, show only what the tool in
hand can be set to, so most tools show none:
- The pencil and the eraser have a size each, 1 to 4 pixels across: one button shows it,
  drawn as the pixels it covers, and opens the four sizes. A size is a disc, so thick
  strokes are as thick on a diagonal. The pencil stays thin while
  the eraser is wide. A larger area is selected and cleared (Delete).
- **Symmetry** draws mirrored, left and right, across the middle of a sprite's frame, of
  each tile of a tileset and of each character of a font; a dashed line marks the middle.
- The pencil at 1 pixel is always **pixel-perfect**: where a stroke turns a corner, the
  corner pixel is taken back, so freehand lines stay one pixel thin. A click puts down any
  pixel.
- The pencil puts down the **Color** (its dropdown, beside symmetry, says which), or shades: **Darker** changes each color it goes over
  into its shadow (the palette's, see [Shadows](drawing.md#shadows)), **Lighter** into the
  color it is the shadow of (the closest, when several share it); see-through colors too. A
  pixel changes once a stroke, however often it is gone over; empty pixels stay empty. Shading is drawn as the
  pencil draws, at its size and mirrored with symmetry, so a broad shadow is one stroke.
  Picking a color puts the color down again.
- The rectangle and the **ellipse** draw their outline or filled. While dragging, their
  size shows above the pointer: an exact circle without ⇧, on a touch screen.

**The animation panel**, under the board, shows the frames of the sprite being drawn, in order, on the board's color:
click one to draw in it, drag one to move it (the others slide aside). At its right, **+** adds a
blank frame after the one drawn, then come duplicate and delete. **Play** plays the sprite where
it is, on the board, until you draw; at the left are its speed (frames per second) and **onion
skin**: the frame before (the last one, under the first), faint, under the frame drawn. The panel
is there for every sprite, with one frame too. A sprite is one animation: a hero has `hero-idle`
and `hero-walk`, a sprite each. An [autotile](maps.md#autotiles) has frames too; a plain tileset
and a font have none.

The brush sizes and onion skin are kept by the browser; symmetry is off when the editor opens.

**Linked copies**: the same pixels, wherever they are on the board, drawn in once. Select a
hat in one frame and the selection bar says how many copies of it there are (**Copies 12**):
in every frame of every sprite, tileset and font, each pixel the same as in the selection,
empty ones included (nothing is behind a sprite on the board). F (or Copies) links them: the
board dims but for the copies, each sprite shows a frame that has one, and in the frames
strip a dot marks the frames with one, the others dimmed (the hat is not the same there:
fix them by hand). Every drawing tool then draws in a copy, any one on the board, and
nowhere else; each copy changes with each pixel, and one undo takes back a stroke in all of
them. With Select, a click on a copy leaves it out (dashed) or brings it back; a click
elsewhere starts a new selection. Delete clears every copy. Esc, Done or F lets them go:
nothing about the link is saved. A selection links at least 16 pixels of more than one
color, as fewer, or one color, are found everywhere by chance. Changing the frames of a
linked sprite (adding, deleting, moving one) or its size ends the link; flipping, turning,
cutting and pasting wait for Done.

**The list**, on the left, holds everything on the board: the groups, which
open and close as folders, then the sprites, tilesets and fonts in none, by name. It works as
[the Code page's](#the-code-page):

- Over it, the magnifier [searches the game](#searching-the-game), and the **+** makes a sprite, a
  tileset or a font in the group selected, or a **New Group**. A sprite's name is typed in the list; it is one tile large, and with the Move tool (V)
  its corners resize it. `farm/cow` makes `cow` in the group `farm`. Enter accepts a name, Escape
  gives up.
- A click shows a sprite, a double click closes in on it. The row of the image being drawn is
  lit, its group opened. ⌘ or Ctrl + click selects more rows one by one, ⇧ + click all of them up
  to there.
- Drag what is selected onto a group, or a row in it, to put it there, and onto the rows in no
  group, or under them, to take it out: the group's frame grows when it has no room left. (With a
  finger, drag on the board instead.)
- A right click, or a row's ⋮, has the rest: Rename, Duplicate, Delete.
- After a click in the list, ↑ and ↓ show the next sprite, ← and → close and open a group, F2
  (Enter on a Mac) renames and ⌘⌫ (Delete) deletes what is selected, after asking once; what a map
  still uses stays. The tools keep their keys. With pixels selected on the canvas, Delete clears
  those instead.

**Groups** keep the board in order: a frame with a name, holding sprites, tilesets and fonts
together. With the Move tool (V), drag on the empty board to draw one around what it should
hold, then name it in the list. What is dropped in a frame is in the group, what is dragged out is not. A
group moves with all it holds, by its name or where it is empty; a corner makes it larger or
smaller. In the list, opening it goes to it, and its menu also packs what it holds tightly in a
square, a little apart, its frame around them (**Repack**), takes the frame away (**Ungroup**:
everything stays where it is), or deletes it with all it holds. There are no groups in groups. In the game folder a group is a folder (`sprites/farm/cow.png`), and it
changes nothing in the game: the sprite is still `sprite('cow')`, so two sprites in two
groups cannot have the same name.

**Tilesets** sit on the board and are drawn like
sprites, with their tile grid shown; a plain one is 4 to 32 tiles wide: its columns and rows change
from its bottom right corner (its tiles keep their column and row, and those past a smaller size are cut), and it has no frames; its picture fills the panel and scrolls with two fingers or the wheel; a pinch or ⌘, ⌥ or Ctrl + wheel zooms it, as do the − and + at the bottom of the panel, where the bar also says which tile the pointer is on, or the tiles picked; an autotile is 4 × 4 tiles, its template shown faintly over
it, never resized, and may have frames (see [Autotiles](maps.md#autotiles)). While a box is chosen, the tiles'
boxes and the boxes of each sprite's frame shown appear in their tag's color, hatched for
the one being drawn, outlined for the others; with the Layer tool, the tiles on a layer of
their own are marked with its place from the bottom, those on the layer chosen tinted in
blue.

**The image's card**, on the right under the palette, shows the image being
drawn as a sheet: its name and size, then its settings, a row each: a sprite's **Origin**, where it is (X and Y) and a button that
takes the Origin tool to click it on the sprite (O); its **Place on maps** switch, and once
placed on maps its **Layer**, picked from the game's. Then
what is placed on it, a section each, marked as the board marks it: a sprite's **Points**, a
tileset's **Layers** (U, made on the Settings page), and
every image's **Boxes** (see [Points](drawing.md#points), [Layers](maps.md#layers), [Boxes and tags](boxes.md#boxes-and-tags)). A row
chooses what it places and the tool with it. A font has no card. Opening another kind of image while one of these tools is
in use gives the pencil back.

The **world editor** (World, in the switch at the left of the top bar) shows every map at
its place (see [The world page](world.md#the-world-page)). Zoom, pan and undo work as on the board.

| Action | Keyboard / mouse |
| --- | --- |
| Mode: Maps, Tiles (painting), Objects | 1, 2, 3 |
| Maps: move a map (drag it), resize the map selected from any corner | |
| Objects: Select | V |
| Tiles and Objects: pencil; eraser (Tiles: of the layer chosen in its bar) | B, E |
| The eraser's layer, down and up its bar (All layers above the top one) | [, ] |
| Tiles: Fill, what the pencil holds, over the cells joined that hold the same on its layer | G |
| Tiles: the rectangle, what the pencil holds, over the cells dragged across | R |
| Eyedropper (Tiles: the top tile, the one under it when taken again on the same cell; Objects: the actor or sprite in front) | I |
| Flip horizontally, vertically; rotate 90° clockwise: the tiles the pencil holds (also in the bar beside the tools), or the sprites selected (also in their card) | ⇧H, ⇧V, ⇧T |
| Copy, cut, paste, duplicate, select all, delete | ⌘C, ⌘X, ⌘V, ⌘D, ⌘A, Delete |
| Show every map | 0 |
| Select nothing; then back to the board | Esc |

## The Code page

On the Mac, **Code** (last in the switch) writes the game's code inside the editor, with
TypeScript 7's own language server: the compiler that blocks Play, so the page and the build
never disagree.

- On the left, the files, as in VS Code: a tree of the game's folders, `services/`, `actors/`,
  `code/` and `shaders/`, each with any folders inside, then `render.ts`. A click opens a file,
  or opens and closes a folder; those closed stay so the next time, and count the errors in them.
- Over the files, the magnifier [searches the game](#searching-the-game), and the **+** makes a
  **New File** or a **New Folder**. A field opens in the folder
  selected (or the selected file's), and the name is typed there: Enter makes it, Esc gives up.
  The folder says what the file is, so its ending is not typed: a file of `actors/` is an actor,
  one of `shaders/` a shader; in `code/`, type `.txt` for a text (see
  [The game folder](folder.md)). `enemies/slime` makes the folder too.
  A new actor or service holds only its class, named after the file
  (`export default class BigSlime extends Actor {}`); a new code file or text is empty; a new
  shader draws the art as it is.
- **Drag** files and folders to another folder; over a closed one, wait and it opens. ⌘-click and
  ⇧-click select several. They stay in their folder at the top (an actor stays in `actors/`).
  Every import follows.
- **Right-click** a row, or click the **⋮** at its right (there under the pointer, and on the rows
  selected), for New File, New Folder, Rename and Delete. The keys, in the list:

  | | |
  | --- | --- |
  | Move in the tree; open and close a folder | ↑ ↓; → ← |
  | Open a file | ⌘↓; Space, to stay in the list |
  | Rename | Enter or F2 |
  | Delete | ⌘⌫ |
  | Undo, redo what was done to files | ⌘Z, ⇧⌘Z |

- `render.ts` and `shaders/` hold how the game draws ([Rendering](rendering.md)): the
  **pipeline**, the **base shaders** (`sprite`, `fill`, `text`), always listed, and the game's
  own shaders. The pipeline
  and the base shaders are marked **base** while they are the engine's. A base one opens read only;
  **Modify** over it copies it into the game, to edit, and **Revert**, then in the same place,
  deletes the copy. A shader is colored as GLSL there, without completion or errors as you type:
  its mistakes show with the build's errors, and Play finds those only a GPU can.
- Beside them, the open file, under its folders and its name: completion (the engine and the game's own classes), types on
  hover, signature help, errors underlined as you type, go to definition (⌘-click, F12; into
  `lucarne/lucarne.d.ts` too, read only), find references (⇧F12), rename a symbol everywhere (F2),
  comment (⌘/), format (⇧⌥F: 2 spaces, no semicolons, never automatic). Each file keeps its
  own undo while the editor is open.
- In the top bar, the build: Building…, Saved, or how many errors; under the file, every error (the
  rules', the build's, tsc's), its file and line first, each a link to its place.
- Saved like everything else, about 0.4 s after the last keystroke; ⌘S only saves now, ⌘↵
  plays. A file changed by another app (an AI, git) reloads in place, cursor kept; one changed
  while typed in is as on disk, and ⌘Z brings back what was typed. One deleted by another app
  closes; deleted while typed in, ⌘Z in the list brings it back with what was typed.
- **Rename** renames the file and its class together, every import and every
  use, and an actor in every map that places it; a text, in every import of it. **Delete** asks first (an actor still placed
  says how many times; those places show red). Both are undone with ⌘Z in the list.
- **⌘P** finds any file, as everything else ([Searching the game](#searching-the-game)). An
  error of the running game links to its place in the game's files (the build keeps `game.js`'s source map in memory), and so does
  an actor's picture that fails on the World page; there, **Code** opens the actors selected.
