# Music

## Music

Songs are notes, played by recorded instruments: no synthesis, no effects, no settings.
The **Music** page (after World) makes them. It works like the pixel editor: the **songs** on the
left (like the sprites), in [groups](editor.md#maps-songs-and-sounds) or in none, the song in the
middle, under a bar with the tools (pencil, eraser, select) and Play, and
on the right the song open: its length, its tempo and its time, then its **instruments** (what is
painted with).

- **The grid** is time from left to right, in sixteenth notes (a line at every beat, a
  stronger one at every bar, one at every sixteenth once zoomed in), and the notes from
  bottom to top, a row each: a piano's black keys a little darker, a line
  under every C, which is named. A note starts and lasts a whole number of sixteenths. There
  is no key and no scale: every note is there. On the left, the note of the row under the pointer is named: a click there plays it.
- **A song has each instrument once**, and each one a color. **+**, over them, adds one: a click on a name
  plays it, as often as wanted, and Add takes it; one already in the song can't be picked.
  **Replace…** in an instrument's menu plays its notes with another. Every instrument is on
  the grid: the selected one filled with its color, the others faint and outlined in theirs
  behind it (they are edited by picking them in the list; hovering one there outlines its
  notes in its color). The speaker on an instrument's row mutes it while the song is edited
  (the game always plays every instrument). Several notes at once are a chord,
  but an instrument never covers itself: when a note starts while the same pitch still
  sounds there, the earlier one stops, as a string struck again starts over. A drum (an
  instrument without a note) has no pitch: it is a row of hits, under the notes, with its color on the left (its name shows under the pointer).
- **Accompany** (in an instrument's menu) writes chords under the song for that instrument,
  replacing its notes (one undo). It finds the song's key, then a chord every half bar (every
  bar in 3/4) among the key's chords: the one whose notes sound the longest there, a note on
  the beat counting more. Each other instrument (not the drums) has one vote, whatever its
  number of notes: an accompaniment written before reinforces the melody it follows, without
  drowning a melody changed since (Accompany it again). A near tie keeps the chord before.
  The instrument decides how the chords are played, under the melody (the instrument that
  plays highest): held (a bow, a breath), the chord held, or its root if the instrument is
  low (recorded under C4); struck or plucked, an arpeggio in eighths, or the root on the
  chord's first beat and the fifth on the others if it is low. They are notes like any
  other, to change by hand.
- **The pencil** places a note of the length last used (drag to make it longer); a click on a
  note selects it (⇧ adds one or takes it away), dragging its body moves the notes selected,
  its end lengthens it. On a drum's row, a click places or takes away a hit. **Select** draws
  a box, or picks notes the same way: the arrows move the notes (⇧: a bar, an octave),
  ⌘C, ⌘X, ⌘V (where playing starts), ⌘D, Delete.
- **Singing** (the ● button over the grid, or R) writes a melody without placing each note:
  a popup counts in with a click at the song's tempo (two bars at 120, at least 4 seconds,
  the time a microphone takes to wake up), then keeps the beat while you sing. Done (Enter,
  Space or R) turns the whole take into notes of the selected instrument, its first beat on the
  marker where playing starts. They replace what was there up to the last note sung
  (singing a passage again is how it is fixed) and come selected, to be moved if they
  landed a little off. Each note is a stretch of voice on one semitone, rounded to the
  nearest one after taking out how sharp or flat the whole take is; a slide into a note is
  that note, and a dip or a consonant ("doo doo", "frère") starts a new one. The take is
  then cleaned onto the sixteenth grid: moved by how late it was sung (the microphone's
  delay and the singer's, which the browser does not tell), following a singer who hurries
  or drags; a note is held over a breath up to the next; a single step glued to a note
  beside it is part of it. On a drum, each attack (a clap, "ts", "k") is a hit. The take is one undo;
  Escape cancels it. The notes stay in the octave sung: ⇧↑ moves them an octave. Humming
  tracks better than words. The browser only gives the microphone on localhost or https.
- **Bars** are selected by dragging across the ruler: a section, every instrument at once.
  ⌘C, ⌘X, ⌘V (where playing starts), ⌘D, Delete act on the whole section; dragging it in the
  ruler, or ← →, moves it by bars. A section pasted, duplicated or moved replaces what was on
  the bars it lands on. A click in the grid or on a note goes back to selecting notes.
- **The flag** (▾ in the ruler) is always on the start of a bar: a click on a bar puts it there,
  and selecting bars puts it on the first one. **+** at the right end of its bar (of the bars
  selected; shown while the pointer is on the ruler, or bars are selected) adds an empty bar right after it and pushes the rest of the song right; **−** takes its
  bar (the bars selected) out and pulls the rest left. Keys: I and ⇧Delete.
- **The selection bar** floats over the grid with the select tool, or while bars are
  selected, as on the Pixels page: Copy, Cut, Paste, Duplicate, Clear, and Done (Enter),
  which lets the selection go.
- **The song loops** while it is painted (Space, or Play over the grid), and a note plays as
  it is placed. The ruler on top shows the bars. Play plays from the flag: the whole song in a loop, or only the bars selected.
  Play again stops, and the flag stays where it was, to hear the same passage again. **Stop** (■, or Enter with nothing
  selected) goes back to the beginning with nothing selected, to hear the song from its start.
  A song ends with the bar of its last note: it grows as it is painted. It has two
  settings, at the top right, under its name: its **tempo**, in quarter notes per minute (bpm, 120 unless set),
  and its **time**: 4/4 (bars of 16 sixteenths, the default), 3/4 (12 sixteenths in 3
  beats) or 6/8 (12 sixteenths in 2 beats). The time only says where the bars and beats
  fall: changing it moves no note and changes no speed.

```json
{
  "tempo": 90,
  "time": "6/8",
  "instruments": {
    "harp": [[0, "C5", 4], [4, "E5", 2], [6, "G5", 2]],
    "bass-drum": [[0], [8]]
  }
}
```

Each instrument is a key, in the order they are listed, with its notes. A note is
`[step, pitch, length]` in sixteenths, `[step]` on a drum. The tempo is written
only when it is not 120, the time only when it is not 4/4.

**An instrument is the recording of one note.** The engine plays it, and does nothing else:

1. A note plays the recording from its start, faster or slower for its pitch.
2. When the note ends, it fades out in a tenth of a second.
3. If the note lasts longer than the recording, its last 5 waves repeat: a steady tone. With a
   `"loop"` in its `.json`, all of it repeats from that second on (a stream, the wind).

Every instrument sounds as loud as the others: when it is loaded, the engine measures its
first quarter of a second and turns it up or down to the same level, so a drum's short hit
is heard next to a held flute. Its file is not changed. Then its **volume** turns it up or
down, from −12 to +12 dB, for what the measure misses (a hit covered by held notes, a low
sound heard less), set by ear in its `.json`, for every song of the game. The editor has
no control for it: the engine's instruments come with theirs, and a game's own recording
is imported at its level. A game's volume for one of the engine's is a `.json` alone in
`instruments/`.
A song that would go past full volume is turned down as a whole, every instrument by the
same amount.

Every instrument plays at 16 kHz, 16-bit: soft like an old console, without its grit. The engine has twenty,
usable by name in every game (`runtime/sound/instruments/`, from the University of Iowa's
Musical Instrument Samples and VSCO 2 Community Edition, see `SOURCES.md`): winds (flute,
alto-flute, oboe, bassoon, horn, trumpet, organ), strings (violin, viola, cello,
cello-pizzicato, harp), struck (bells, marimba) and drums (bass-drum, tenor-drum, snare,
tambourine, triangle, claves). The [samples made for sounds](sounds.md#samples) are instruments too,
last in the list. **Import an instrument…** (in the instrument
list) turns any recording of one note into one of the game's (`instruments/<name>.wav`):
it starts at the note, is cut before the player stops (a held sound, whose end then
repeats) or once it has died out (a strike, a pluck), is tuned exactly to its note, and is
stored at 16 kHz, 16-bit. It reads uncompressed WAV files (whole numbers or floating point,
any number of channels) and refuses compressed ones. Its `.json` holds that note; without one, it is a drum. A game's
instrument with the name of a built-in one replaces it in that game.

A game plays its songs for each player, by name:

```ts
import { players, song } from 'lucarne'

players[0].music = song('forest')            // songs/forest.json; a wrong name fails here
for (const p of players) p.music = song('boss')   // everyone
hero.player.music = null                     // silence for that hero's player
```

- **Each player hears their own**: a guest in the forest hears the forest while the host is in
  town. A game for one player sets `players[0].music`.
- One song at a time, looping. Setting the song already playing changes nothing (setting it
  every update is fine); another one fades the old one out quickly and starts from its
  beginning.
- The editor's pause (Esc) silences it, and it goes on where it was; ■ stops it.
- The first time a song is heard, it starts a moment late (a few tenths of a second): it is
  made then, in the background, so that the game never stops for it. It is kept for the next
  times, also after ■ and ▶, until the song or one of its instruments changes.
- The music plays 9 dB under the sounds (6, and 3 that a sound in the middle loses by being
  placed left or right): a song plays all the time, a sound for a moment, and at the same
  level the music would cover them.
