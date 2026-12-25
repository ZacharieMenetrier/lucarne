# The layout of the editor's pages

- **On the Pixels page, what the game has is on the left, what one works with is on the right**
  (decided with the user, 2026-12-23): the list of sprites is docked on the left; the palette on
  the right, then the settings of what is open. The tools float on the board, at its left, what the
  tool in hand can be set to beside them.
- **The World page has three modes, an icon each at its left edge** (decided with the user,
  2026-12-23, after Figma): Maps, Tiles, Objects. The icon chooses the panel beside it (the list of
  maps, the tileset, the objects), what reacts on the maps, and the tools. **Why:** one works on one
  of the three at a time, and each gets the whole panel. One rule to learn: maps react in Maps,
  tiles in Tiles, objects in Objects, so a tool that does nothing here is never shown. The Map tool
  is gone, its mode being one. All panels are as wide, so that the maps never move.
  **The cost:** the list of maps is out of sight while painting; ⌘P goes to a map without leaving the
  mode.
- **The tools are at the same place on the Pixels and World pages**, at the left of the work, their options beside
  them: the hand finds them without looking. Rejected on the World page: the tools at the bottom, in
  the middle, their options over them (built first, to spare the left a third strip).
- **On the Music page the tools are in a bar over the song, with what plays it** (decided with the
  user, 2026-12-24, after what most music apps do): the tools at its left, Play, Stop and Sing in its
  middle, nothing under the song. **Why:** every edge of a song says something (the keys, the first
  bar, the bars' numbers, the drums), so what floats there hides some of it, and a song wants all the
  width there is. The tools keep their corner, in a row instead of a column.
  Rejected: the tools floating as on the other pages, on the far end of a long piano (built first:
  the keys became a ladder of dark stripes, and the tools seemed to cover something); the song as a
  sheet with room around it, the tools beside it (it loses width, and a song is a strip, not a
  drawing); a column for them between the songs and the keys; no tools, their work done by gestures
  (a drag on the grid already draws a long note, so a box to select would need ⇧, or placing a
  note a double click).
- **No piano beside the song's grid** (decided with the user, 2026-12-24): a narrow margin names each C
  and the note under the pointer, and shows each drum's color, the one it has in the list. **Why:**
  the rows already say which keys are black, and the keyboard took twice the room for nothing more.
- **The right of the Music page is the song open** (decided with the user, 2026-12-23): its name and
  length, its tempo and its time, then its instruments. The settings come first, unlike the Pixels
  page's: the sprites share the palette, but a song's instruments are its own, and their list
  grows. What plays it is over it.
- **The right of the World page never goes away** (decided with the user, 2026-12-23, after Figma): it
  shows what is selected and, with nothing selected, the map last worked on, as Figma shows the page.
  Rejected, both tried: a panel that comes over the maps with a selection and goes with it; the panel
  always there, saying only "Nothing selected".
- **The panel of what is selected says each thing once** (decided with the user, 2026-12-23): one line,
  `village / villager`, as the objects' folders are written, as high as the head of the list on the
  left, with a button that brings the view right onto the actor, closer than the list of maps does (one
  screen of the game around it). Then its rows, with no line between them, in the page's font. Only
  what can be set has a field; ↺ shows on the row at hand.
  Rejected: the map on a line of its own, with its icon, over the name (built first: heavy); a code
  button (<>) before the name, which did not say what it opened; settings on a map to fill the
  panel (its size, a song, Freeze).
- **An actor's script is a row over its values** (decided with the user, 2026-12-23, after Unity):
  `Script`, then its name, only read, with an arrow: a click opens it on the Code page.
- **What is placed is picked by its picture**: the World page's objects are a grid of pictures, as
  colors and tiles are, not rows. The list on the left has rows: the `guard` of a map and the
  `guard` to place do not look the same.
- **The objects are one scroll, as an emoji picker** (decided with the user, 2026-12-23): the actors'
  folders, then the sprites' groups, a title over each, and one line on top that says the folder of
  the pictures shown and opens the list of them all, to go to one. **Why:** a hundred sprites need
  sorting, but a palette is for seeing: nothing is ever hidden. A folder's title is its whole path
  (`Sprites / farm`, `Actors / enemies / flying`), so the levels need no indent, which would put
  the pictures' columns out of line.
  **Rejected:** folders that fold (they hide the pictures, and ask for that indent); one folder at a
  time (a map mixes them); every folder's name over the pictures (built first: messy, each said
  twice, and Actors and Sprites read as two folders more), or a picture for each (nothing says
  which one); actors and sprites of one place together (what has code and what has none is not
  placed for the same reason).
- **The Code page has the files on the left and the open file in all the rest** (2026-12-24): under a bar
  as high as the head of the list, which says the file as the World page says an actor
  (`actors / enemies / slime.ts`). The list is as wide as those of the Pixels, Music and Sounds pages, so
  that the work starts at the same place from one page to the next. **Nothing at its right:** the
  other pages have there what one works with, and what is open can be set; code is worked on with
  the keyboard, a file has nothing to set, and long lines want the width. Its errors are under it,
  their place first, then what is wrong. What is the engine's says so in the bar, with the one
  thing to do about it: Modify, or Revert once it is the game's.
  Rejected: `custom` in the list on what replaces a base file (it cut the name, and the file is one
  of the game's).
- **The Texts page is laid out as the Code page** (2026-12-25): the sections on the left, the one open
  under its bar, nothing at its right. The text is in a column as wide as a page is read, not the
  whole width: these are sentences. The language and what is left to write are in the bar.
- **What is docked does not fold.**

**Why:** the list and the palette were in one column on the right, one over the other, and read
as one thing, when choosing what to work on and what to work with are two levels.

**Rejected:** a list that folds (it says the design is not trusted); the palette beside the tools
on the left (a wide strip); on the World page, the maps docked on the left and Tiles and Objects as
tabs on the right, over what is selected (built first: the pictures had half a column); the tools in the play bar under the
work, on the Music and Sounds pages; between the palette and the image's card, a gap, the board showing through, or
a floating palette.

**Open:** what tells the palette and the image's card apart on the Pixels page is still a line.
