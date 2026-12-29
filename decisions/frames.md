# Frames

How a sprite's frames are drawn and shown in the editor.

- **One animation per sprite.** `hero-idle` and `hero-walk` are two sprites, and the game says
  which plays: `play(sprite('hero-walk'))`. **Why:** each has its own size, origin, speed and
  points, a file each, and its name is its only name.
  **Rejected:** several named animations in a sprite, as rows or as tags: a second level of
  names in the editor, the files and the API.
- **One frame on the board, all of them under it** (decided with the user, 2026-12-29): the
  board shows the frame drawn, and plays the animation there, where the art is seen as it is.
  The panel under it has the frames in a line, numbered, on the board's color (white art shows
  on it as on the board), with the speed and onion skin at its left, play in the middle, and
  add, duplicate and delete at its right. It is there for every sprite, with one frame too:
  nothing to open. A plain tileset and a font, one image, have none. The board keeps its top
  when the panel comes or goes, so nothing drawn moves.
  **Rejected:** a toggle in the image's card that opened the panel (nothing said the frames were
  there). Built, then dropped: the whole animation in the card; the panel with a preview, larger
  frames and their buttons on them (the board already shows the art playing); the frames flat on
  the board (a corner no longer clearly resized one picture, a frame added pushed the neighbors or
  covered them, and long animations ran off or were cut in lines).
