# Search

⌘P, on every page of the editor (`editor/src/search/`).

- **One field, one list, everything in the game** (decided with the user, 2026-12-22): sprites,
  tilesets, fonts, maps, songs, sounds, instruments, code, texts and shaders, the best match
  first. The kind is a word to type like another (`chest sound`), and is written on the row.
  **Why:** the names are the game's own, so whoever searches knows some of them, but not always
  which page a thing is on. **Rejected:** tabs or filters by kind (one more thing to set before
  typing); a group per name, with a thing's art, code and sounds together (a sprite and an actor
  of the same name are two files, and either may be the one wanted).
- **Every row has a picture, all in a box of one size** (decided with the user), so the rows
  have one height and the eye goes down one column. A picture shows what tells the thing from the
  others: the part of the grid a sound takes, the top left of a map too long to be read whole,
  the first lines of a file after its imports. What draws nothing alone (a spawner, a shader that
  fills with a color it is given) shows its code.
- **Words, not letters**: a word typed is a word of the name, its start, or a run of its
  letters. **Rejected:** letters found anywhere in order (`hr` for `hero_run`), as code editors
  do: with hundreds of names, it always finds something, seldom the thing.
- **A text of the game is found by what it says** (2026-12-25), after the names: whoever looks for a
  line knows its words, not what the code calls it. Its row shows them. Only texts: the words of the
  code are not searched here.
- **Opening something looks at it** (decided with the user, 2026-12-22): from the search or from
  a page's list, a sprite, tileset, font or map comes to the middle at a zoom to work on it
  (`openedZoom` in `editor/src/viewport.ts`), and an actor or a sprite on a map with one screen of
  the game around it. **Rejected:** keeping the zoom and only bringing it in sight, as before: a
  sprite opened after a large map was a few pixels wide.
- **Open: searching by meaning** (`weapon` finding `sword`). Not now, decided with the user:
  names and kinds first. Tried on a real game's names with macOS's word vectors, it worked for
  weapon, vehicle, animal and furniture, failed for money (`coin` far down), and did not know
  bomb, bullet or medkit. What would fit the editor, which works offline: a table of word vectors
  (about 2 MB), or a model that looks at the pictures (55 to 100 MB, not tried on pixel art).
  **Rejected:** an AI online: a key, a connection, and the game's content sent out.
