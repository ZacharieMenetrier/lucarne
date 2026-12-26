# Sounds and volume

## Sounds

Sound effects are drawn: a jump, a coin or an explosion is a shape in time, and each color of
the drawing is a **sample**, a short recording played higher or lower. The **Sounds** page (after
Music) makes them: the game's sounds on the left, the sound in the middle under its tools and
Play (Space), and on the right its settings, then the samples to draw with.

- **The grid** is time from left to right by 24 rows of pitch. The rows are a pentatonic scale
  (no wrong note), from C2 at the bottom to G6; a click on their names, at the left, plays them.
  It goes on to the right, up to 240 columns: scroll, or draw past the edge. A pinch, or ⌘ and the
  wheel, zooms. The ruler says the time, and past the end of the sound the grid is darker.
- **The pencil** (B) places pixels of the sample in hand: a click on one of them erases it. **The
  eraser** (E), or the right button, takes any away. A pixel plays as it is placed.
- **Neighbouring pixels of one color are one note**, held on a row, or sliding to another (a line
  joins them); an empty column between them starts a new note. A color has one pixel per column at most,
  but several colors can share a column: a low Boom under a burst of Noise is an explosion.
- **The bars under the grid** are how loud each column is, from the loudest at the top to silence at
  the bottom: drag across them, whatever the tool. It is the volume of all that sounds there, what still rings included: past the last
  pixel it cuts a ring short.
- **The settings** are for the whole sound, and changing one plays it: **Tempo**, how fast the
  columns go by (4 to 120 a second); **Echo**, from Off to Huge; **Volume**, down to 40 dB under
  the loudest.
- **The die** (R) makes a variation of the sound, a little higher, faster or bent, or makes one up when
  nothing is drawn; **the broom** takes every pixel away. Undo and redo are ⌘Z, ⇧⌘Z.
- **Loop**, next to Play (L), plays the sound over and over, as a game can, and goes on as
  you change it. It is how the editor plays, not part of the sound. A loop is as long as the
  drawing, to its last pixel (empty columns at the start are its pause). What rings past its
  end goes on into the next time round, as in a room: there is no seam. A sample that
  lasts (a stream, a wind), drawn from the first column to the last, goes round without starting
  again; one that rings (a pluck, a drop) is struck again each time.

### Samples

A click on a sample plays it and takes it in hand. The engine has 22 made for sounds. Some last as long
as they are drawn: Soft, Retro and Buzz (tones), Sparkle, Voice, Growl, Creak, Noise, Wind,
Stream, Fire and Rustle. The others are struck, and ring to their end: Pluck, Twang, Glass, Metal,
Click, Wood, Slime, Water, Bird and Boom. The [songs' instruments](music.md) and drums are under
them: every instrument is a sample, and a song can play every sample.

**+**, over them, adds the game's own: **Record…** with the microphone (a word, a door, keys), or
**Import a File…**. Silence before and after it is cut, and its note is found, so that the rows play it in tune. **Lasts
as long as it is drawn** says whether it repeats, as a stream does, or plays once. It is saved in
`instruments/`, as [an instrument is](music.md).

### The file

```json
{
  "tempo": 20,
  "echo": "a-little",
  "instruments": {
    "noise": [19, 5, 3, 2, 1, 1, 0, 0],
    "boom": [null, 4]
  },
  "volume": [23, 23, 23, 20, 16, 12, 8, 4]
}
```

Each sample's row in each column, 0 at the bottom to 23, up to its last pixel (`null`: empty);
each column's volume (0, silent, to 23), the last one staying after it. The rest is there only
when it is not the default: `"tempo": 30`, `"echo": "off"` (then `a-little`, `some`, `lots`, `huge`),
`"level": 23` (the whole sound's volume). A sound of an earlier version, with a `texture`, is still read,
and is saved this way at its next change.

The engine makes the sound from that file, and it sounds like the music: mono, 16 kHz,
16-bit. It varies a hair each time it is made, so repeats are not identical. A game has only its
own sounds, the ones in its `sounds/` folder. **New Sound**, over their list, names a new one and
picks what it starts from: empty, or one of 39 presets (coin, jump, laser, bomb, footstep,
water-drop, door-creak, campfire, birdsong, grunt…), each played when pressed. A preset is copied
into the game; the presets themselves are the editor's (`editor/sounds/`). The list sorts them in
[groups](editor.md#maps-songs-and-sounds).

### Playing it

A game plays a sound by its name, as it draws a sprite:

```ts
import { Actor, input, sound, wait, type Script } from 'lucarne'

const jump = sound('jump')            // sounds/jump.json; a wrong name fails here

export default class Hero extends Actor {
  create() { this.start(this.control()) }
  *control(): Script {
    for (;;) {
      if (input.pressed('south')) jump.play(this)    // at the hero
      yield wait()
    }
  }
}
```

Where it plays is the only thing a play says:

```ts
jump.play()                   // everyone hears it, centered: a sound of the UI
jump.play(this)               // at this actor, following it while it rings
jump.play({ x: 40, y: 96 })   // at a point of the world
player.play(jump)             // only that player hears it
```

How loud it is and how it sounds are in the file. The engine decides the rest:

- **Each player hears from their own screen**: a sound anywhere on it is at full volume,
  placed left or right by where it is (never all in one ear); beyond the edge it fades, to
  silence half a screen further; up and down count as distance only. A sound in another map
  than the player's camera is not heard.
- **A sound played again while it still rings starts over** for that player (the earlier one
  stops, without a click), as a string struck again does in the music: picking up coins in a row never piles
  up into something louder. Different sounds play together.
- **Repeats are not identical**: each sound is made four times (the first when the game
  starts, the others right after, in the background), and a play picks one that was not the
  last.
- **Freezing never stops a sound**: frozen actors only start none. The editor's own pause
  (Esc) and ■ stop every sound. A sound plays in a script or `create()`, never in `draw()`.
  Sounds wait for the first key or touch when the game was opened without one (`?play`): a
  browser plays nothing before.

## Loops

A campfire, an engine, the rain: `loop()` plays a sound over and over, and gives the loop, to
stop it. Any sound can loop, as **Loop** plays it on the Sounds page.

```ts
// actors/campfire.ts
create() { sound('campfire').loop(this) }        // from the fire, until it is removed

// in a script: a boat's motor
const motor = sound('motor').loop(this)
yield* this.cross()
motor.stop()

// in a service: rain, everywhere on that player's screen
const rain = player.loop(sound('rain'))
```

- It is heard from where a play is: `loop()` everywhere, `loop(this)` from the actor, following
  it, `loop({ x, y })` from a point, `player.loop(sound)` for that player alone.
- **It goes on until `stop()`**, which fades it out quickly. Removing the actor stops its loops,
  so a campfire has nothing to keep. To stop one from another script, keep it in a field
  (`motor: Loop | null = null`).
- An actor, a point or a player has as many loops as it needs, one of each sound: looping a sound
  where it loops already gives that same loop (every update is fine).
- **The same sound at several actors is one loop**, as loud as its loudest: ten torches are no
  louder than one, and it is placed among them.
- A sound may loop and be played at once: neither stops the other.
- **Freezing never stops a loop**: the fire crackles on behind a dialogue. The editor's pause
  (Esc) silences it, and it starts again when the game goes on. `game.restart()` ends them all.
- The first time a loop is heard, it may start a moment late: it is made then, in the
  background.

## Volume

Each player hears the game at their own volume: all of it, the music, and the sounds, each
from 0 (silent) to 1 (as made, where each starts).

```ts
player.volume.all = 0.8
player.volume.music = 0.5      // half way down
player.volume.sounds = 0
```

- **The steps are even to the ear**: 0.5 is half way down a slider, 20 dB under 1, as the
  Sounds page's volumes (40 dB from 1 to just above 0). A game's slider of ten steps sets
  0, 0.1, … 1.
- **A guest hears theirs on their own machine**: their options menu, drawn by the host's game,
  sets their `player.volume`, and the host sends it with their picture.
- **Nothing remembers it**: a fresh game starts at 1. A game with a volume setting keeps it
  in its saves and sets it again when it starts, or when a player joins, under their id:

```ts
// The game service.
create() {
  const v = saves.read('volume') as { music: number; sounds: number } | null
  if (v) Object.assign(players[0].volume, v)
}
```

- The editor's Music and Sounds pages play at full volume, whatever a game set: what is made
  there is heard as it is.
- **The engine never lets it crackle**: past full scale (two sounds at their peak, or a sound
  over a loud passage of a song), the whole sound is turned down for a moment, only then.
