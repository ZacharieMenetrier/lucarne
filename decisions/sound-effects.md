# Sound effects

The Sounds page began as the user's own Pixel SFX tool (2026-11-23): one synthesized texture per
sound, with grit, glide, ring. It was redone with samples (decided with the user, 2026-12-24).

- **Drawn with samples.** A grid of time by pentatonic pitch, a volume per column, and each color
  a sample. `sounds/<name>.json` keeps the drawing, readable; the sound is made from it.
  **Why:** one texture per sound was arbitrary and limited: what was not in the list could not be
  made, and an explosion is several things at once. A sample can be anything, one's own voice included, and
  a stream, a fire or a creak is there at the first pixel.
  **Rejected:** textures with their settings; a synthesizer such as sfxr's, even a small one
  (many parameters, whose names say nothing of what is heard; water, fire and speech are hard to reach);
  curves for the pitch and the volume instead of the grid.
- **A sample is an instrument**: the same files, one list, for the songs and the sounds. **Why:**
  both are a recording played higher or lower; two kinds would need two folders, two imports and
  a rule to tell them apart.
- **As few rules as there can be**: neighbours of one color are one note that slides, a gap starts
  another. That replaces glide. A column's volume replaces ring: it applies to all that sounds, so 0 cuts it.
- **A tempo, and as many columns as needed** (decided with the user): most sounds fit in 24 columns, and
  nothing adds or removes columns, one draws further. At most 240: a change plays the sound at once,
  and a longer one takes too long to make.
- **The grid is the song's, but for what a sound is not** (decided with the user, 2026-12-24). The same:
  it fills the page, under a ruler and beside the notes' names, scrolls and zooms, and a held note is one
  block (`editor/src/timeline.ts` is what they share). Different: every row is always there, so
  it only goes sideways; cells have lines, as it is drawn a pixel at a time; the ruler says the time, as there are
  no bars; every sample is in full color, as they make one sound.
  **Rejected:** a square of tiles in the middle that grew by 12 columns (built first: it read as a
  limit); round seconds on the ruler (they fell between the grid's lines).
- **The volumes are a lane under the grid**, where a song has its drums, always seen. **Why:** a
  volume tool was a mode, its bars over the pixels; without it, the tools are the pencil and the eraser.
- **Echo stays the engine's**: it is the room, not the sound, and no sample can hold it.
- **The engine's samples** (`runtime/sound/samples/`) were made from the old textures, so that
  the sounds drawn with them stay close. Tonal pops read as water, not fire.
- **Sounds with a texture are still read** (`runtime/sound/textures.ts`): published games and the
  Community store have some. It is the only place that knows them.
- **The die makes a variation** of the sound open, not another sound: rolling again looks around
  what one has.
- **Mono, 16 kHz, 16-bit**, like the music.
- **Playing**: `sound('jump').play()`, no settings: where it plays is all a play says. A sound
  played again while it rings starts over (no overlap). Four takes are made per sound, the
  first at load, the rest in a Worker, and a play picks one that was not the last.
- **Rendering is plain synchronous JavaScript**. The echo matches Web Audio's graph (its 128-frame
  feedback lag included): it left OfflineAudioContext after about 1 in 5 clicks stayed silent in
  Safari. A change plays the sound, so making one must feel immediate (`npm run bench`).
- **Looping**: no loop flag in the file. The editor's Loop is a view toggle; what rings goes on
  into the next time round, so it repeats with no seam.
- **A game loops a sound as it plays one** (2026-12-26): `sound('motor').loop(this)`, at the
  places `play()` takes, or `player.loop(sound)`; it gives the loop, to `stop()`. Sounds overlap
  (a motor and creaking wood, rain and wind), so an actor or a player has as many as it needs.
  A loop ends with its actor: a play rings to its end after its actor is removed, a loop has no
  end. It goes on while frozen like any sound, and the same sound at several actors is one loop
  (the loudest one's volume, placed among them), as repeats never pile up. Guests online are sent
  what loops with each picture, not when it starts, so who joins in the middle of the rain hears it.
  **Why one of each sound in a place** (looping it again gives the same loop): a script that says
  it at every update would leave loops nobody can stop.
  **Rejected:** a property of the actor or the player, as `player.music` (one song is heard at a
  time, not one sound: two pieces of code would replace each other's); a call every update, as
  `occupy()` (a frozen actor runs no script, so the fire would go silent in every dialogue).

**Open:** a loop whose pitch the game changes (an engine revving); the samples and the converted
sounds were compared with the old ones by measure, not yet all by ear.
