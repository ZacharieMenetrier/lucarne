# The game's code and the Code page

- **Actors and services are found in any folders** of `actors/` and `services/`, at any depth
  (decided with the user, 2026-12-23): every `.ts` there is one (`classFile` in
  `server/layout.mjs`). **Why:** a large game has dozens of actors, and a file in a folder was
  left out of the game without a word.
- **The name never has the folder in it**: `actors/enemies/slime.ts` is `slime`, on the maps and
  in errors. **Why:** folders are only for tidying, as groups are ([groups.md](groups.md)), so
  moving a file breaks no map. The price: a name is used once in all the folders, and the build
  refuses two files that give one class. Unlike groups, folders go in folders: they are code's
  own habit, and nothing on a board has to show them.
- **A helper goes in `code/`**, even one that a single actor uses. **Rejected:** taking a file
  of `actors/` without an actor for a helper: a forgotten `export default` would again leave an
  actor out silently.
- **Shaders too are found in any folders** of `shaders/`, known by their file's name alone
  (`shaderIn`), so moving one changes no code. A base shader is replaced by its name, whatever the
  folder of the game's copy.
- **The list of files does what VS Code's does** (decided with the user, 2026-12-23), so that a hand
  that knows one knows the other: the name
  typed in the tree, where it will be, with what is wrong under it; the same field to rename;
  a click selects and shows, ⌘ and ⇧ select several, dragging moves, a right click has the rest;
  VS Code's keys, the Mac's or the others'. When something is missing, copy what VS Code does. The
  Pixels page's list is the same tree (`editor/src/tree.ts`, [groups.md](groups.md)).
- **New File and New Folder are in the + over the list**, beside the search (2026-12-24), as on every
  page, instead of VS Code's two buttons: one head for every list. The right click has them too.
- **The folder says what a file is**: New File in `actors/` makes an actor. Nothing asks for a kind,
  and the ending is added. **Rejected:** a menu of kinds and a dialog for the name (built first, and
  worse: two steps away from the tree to say what the selected folder already says); a + on every
  folder.
- **A ⋮ on the row under the pointer and on those selected** opens the right click's menu (asked by
  the user, 2026-12-23): the one thing VS Code does not have, as the editor's other lists do, so
  that what can be done to a file is seen without knowing to right-click.
- **Nothing leaves its top folder**: an actor dragged to `code/` would no longer be one.
- **Empty folders stay**, here and on disk, until deleted: one is made before what goes in it.
  Unlike a group ([groups.md](groups.md)), whose folder goes with its last file.
- **Everything done in the list is one undo**, imports, class and maps included.
- **Community items keep `actors/`, `services/` and `shaders/` flat**: an item is small. Adding one still
  sees the game's own actor or shader of the same name, whatever its folder.
