# Groups

Large games have hundreds of sprites: people already lay them out in blocks by place or theme.
A group gives such a block a name (`editor/src/pixels/groups.ts`).

- **A group is a frame on the board and a folder on disk** (`sprites/farm/cow.png`). The folder
  says who is in it, `board.json` only where its frame is. **Why:** an AI, git and the Finder
  see the same order as the board, and there is no second list to keep true. **Rejected:**
  members listed in `board.json` (a file added by another app is in none, and the folder stays
  a heap); tags or colors (one more thing to set).
- **The name in code never has the group in it**: `sprite('cow')`, in any group. **Why:**
  groups are only for tidying, so moving a sprite to another must not break the game. The price:
  a name is used once in all the groups, and Play and the export refuse two files of one name.
- **What is dropped with its middle in the frame is in the group**, nothing else decides it: no
  "add to group" command. So a frame is never drawn over something that is not in it.
- **One level** (decided with the user, 2026-12-22): no groups in groups, neither frames nor
  folders.
- **One list for sprites, tilesets and fonts** (decided with the user, 2026-12-22), with one New
  button whose menu says which. **Why:** a group mixes them (a farm's animals and its ground), and
  tabs by kind would cut it in three. This replaces the Sprites, Tilesets and Fonts tabs.
- **Rows of the list are dragged to a group too**, several at once (decided with the user,
  2026-12-22): sorting hundreds of sprites one by one on the board is too long. The board follows
  the rule above: they are put in the frame, which grows when it is full (on the board, a full
  frame refuses: there, its size is what is looked at).
- **Repack** lays a group out again in the smallest square it finds (`editor/src/pixels/pack.ts`),
  asked by the user, 2026-12-22. It is a command, never done by itself: how a person places
  sprites means something to them. One gap, one shape, no settings.
- **The list does what the Code page's does** ([code.md](code.md)), its folders the groups (decided
  with the user, 2026-12-23): one tree (`editor/src/tree.ts`), so that what is learned in one works
  in the other: the buttons on top, names typed in place, the same menus, keys and dragging. What
  differs: one level; the arrows show what they reach; and Space, Delete and ⌘Z stay the
  board's, as a row is clicked to draw the next moment.
- **A new sprite asks only its name**, and is one tile large: its corners resize it. A tileset and
  a font keep a dialog: a format that never changes, or a font to start from, is chosen by looking.
- **Groups start closed**, then stay as they are left; drawing a sprite opens its own. No count of
  what they hold (taken away by the user, 2026-12-23).
- **Deleting a group deletes what it holds**, as a folder, after asking; Ungroup only takes the
  frame away.
- **Maps, songs and sounds have the same groups, in the same list** (decided with the user,
  2026-12-23): one level, a folder on disk (`maps/caves/entrance.json`), a name used once
  whatever the group (`editor/src/grouplist.ts`, one for the three pages). They have no frame: a
  group of maps is only in the list, as where a map sits in the world is the game's.
- **An empty group of theirs is only in the browser** until something is in it. **Why:** nothing
  could keep it elsewhere: git and GitHub hold no empty folder, and unlike the board they have no
  file that places them. **Rejected:** listing them in `board.json` (three more pages writing one
  file, for a name with nothing under it).
- **A map opens on what is on it, but is no folder:** a click shows the map, only its arrow opens
  it, and nothing is dropped in it. It says no count either.
- **What is done in those lists is not undone with ⌘Z**, which stays the page's: it undoes notes,
  tiles and pixels. Moving back is a drag, and deleting asks first.
- **A new sound keeps its dialog**: what it starts from is chosen by listening.
- **Instruments have no groups**: the Music page lists those of the song open, not the game's.
