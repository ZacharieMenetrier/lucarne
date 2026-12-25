# A game's UI

The engine gives a game what it cannot write itself, and nothing more (2026-11-26):

- `ui()` on the game service: called after every update for each player, it only draws, from
  what the game is now.
- `find(Hero)`, to get an actor from anywhere.
- Waits for scripts: `wait(n)`, `press(button)`, `until(fn)`, signals, `tap(area)`.
- `actor.frozen` and `game.frozen` (2026-12-05): plain booleans that freeze actors' scripts,
  waits and animations. Services are never frozen. Who freezes what during a dialogue or a menu
  is the game's code. There is **no engine pause**: the editor's Esc and ■/▶ are the editor's.
- **Text stands on its capitals** (2026-12-13): `screen.text`'s y is the top of the font's
  capitals, measured from its art (A to Z), and `measure()` is the capitals' block. A font's
  cells keep rows above the capitals for accents and below for descenders, and a game cannot
  know how many: with y at the top of the cell, every box was off by them.
- **A game writes its camera's feel** (2026-12-13): `camera.follow(actor, look?)` and
  `camera.offset`. The engine keeps the timing (`look` runs after every script, so it never
  lags an update) and the room (the actor's map holds the camera); the offset comes after the
  room's edges, so a one-screen room shakes too. Easing, looking ahead and shaking are the
  game's code.
- **`wait(0)` goes on at once** (2026-12-13): a computed delay reaches 0. A script that goes
  on through it a thousand times in one update is stopped there, not left to freeze the page.

- **Texts** (2026-12-22): what the game says is data, in one file (`texts.json`), edited on the Texts
  page or by hand; the code names a text (`player.text('coins', { n })`), and the engine
  picks the player's language from their device (a guest's says its own when it joins). It replaces
  texts written as code, an object for each language (2026-12-21): someone translating should not
  need to open code, and the editor can show what is missing. What code gave is kept: a text's name
  and values are types made from the file (`server/texts.mjs`), so a misspelled one blocks Play.
  - **The page is for writing, the languages come after** (decided with the user, 2026-12-25): most
    games are written long before they are translated, if ever. It is called Texts, and a section
    reads as a document. Rejected: the Languages page built first, a table with a column for each
    language: nobody writes a story in cells, and it widened with every language; one text at a
    time beside a list (what comes before and after is out of sight); cards on a board.
  - **One language at a time, the original over it**: never more than two on the page, however many
    the game has. Rejected: two columns (each is half as wide); the translation alone.
  - **A text says when it shows** (`about`): a writer or a translator sees the words out of the game.
    It is the text's own, not a comment in the file, so every tool keeps it.
  - **Sections are titles, not part of a name**, as a group is for a sprite: texts move freely, and
    the code never says where one is written. A new text's name starts with its section's, since
    names are the whole game's.
  - **No dialogues** (decided with the user, 2026-12-25): a text is text, with its line breaks, and each
    game cuts it into boxes in its own code. Rejected: texts that are lists of boxes, with who speaks.
  - **Play is in the language shown, from this page**: rejected, a "Play in" menu (one more control,
    for what the page already says).
  - **⌘P finds a text by its words**; rejected, a field to filter the page, a second search.
  - A map's line that is shaped as a name (`desert-chest`) is one the code goes by: it is not listed.
  - A missing translation does not block Play: it shows in the first language, and the page counts it.
  - One file, a text on each line with its languages side by side: an AI adds a text or a
    language with one edit. Rejected: a file for each language (a text is then in several places).
  - The lines of the maps are found by what they say, with no name to give them. Rejected: names on
    the maps, which would hide what an actor says on the World page.
  - Rejected: a language menu or setting (the game's own, as every menu); remembering the choice (the
    game's saves do); a larger fixed set of characters in fonts (it would move every font's cells,
    and no set fits Japanese): a font's own come after the fixed ones (`fonts/<name>.json`).
  - Open: scripts written from right to left or whose letters join or stack (Arabic, Hebrew,
    Hindi, Thai).

**Why:** every game wants its dialogue, menus and HUD differently. With online coop, one
player's dialogue must not stop the others' game, so a single pause cannot work.

**Rejected:** a camera shake, lerp or dead zone in the engine; a follow function that gives a
point and lets that point's map hold the camera (looking ahead at a door would show the next
room); an offset clamped to the map; a font's baseline, ascent or descent as numbers to add (a game would still do the
arithmetic, and get it wrong); a line height set apart from the art; text alignment options
(`lineWidth` and `lines` center a line in one subtraction); engine dialogue boxes, menus,
panel or cursor sprite conventions, presets or overridable defaults; `game.pause()`; an
engine store (services hold state); waits tied to an actor that stop when it is removed (an
NPC leaving mid-conversation would leave its line on screen forever).

**Simple means minimal.** In the editor as in the API, "simple" means the fewest controls,
marks and settings, never guides or safeguards for beginners (the Music page has no
highlighted "safe" rows). Badly made art or music with a minimal tool is the maker's.
