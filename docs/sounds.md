# Sounds and volume

## Sounds

Sound effects are drawn, not recorded: a jump, a coin or an explosion is a shape in time.
The **Sounds** page (after Music) makes them: the tools on the left, the sound in the
middle with Play under it (Space), its settings and the game's sounds on the right.

- **The grid** is 24 columns of time by 24 rows of pitch, at most one pixel per column. The
  rows are a pentatonic scale (no wrong note), from C2 at the bottom to G6, a lighter row at
  every C. **The pencil** places pixels (a click on one, or the right button, erases), **the
  eraser** takes them away, and **volume** sets how loud each column is, as bars: from
  the loudest at the top down to 40 dB under it. A pixel plays as it is placed.
- **The settings** are for the whole sound, and changing one plays it. **Texture**, its
  source. Held ones join neighbouring pixels in one line: Soft (a sine), Retro (a triangle),
  Buzz (hum, insects, motors, buzzers), Voice (grunts to squeaks: the pitch is the size of the
  creature, a louder column opens its mouth), Sparkle (magic: small bells around the note),
  Stream (running water: a rush with droplets over it), Creak (stick and slip: low a slow
  door creak or a ratchet, high a squeal), Noise (footsteps, explosions), Wind (howling when
  loud, whooshes), Fire (bursts of crackles over a low, lapping roar, a whoomph where a line
  begins, a sizzle up high) and Rustle (leaves, paper, gravel). For the grainy ones (Sparkle, Stream, Fire, Rustle) a louder
  column is also denser. Struck ones make every pixel a hit: Pluck, Twang (a bowstring, a
  spring's boing), Glass, Metal, Wood, Click, Water (a drop), Slime (squishes, mud) and Bird
  (chirps; with glide, one call along the line). **Grit** (Clean, Warm, Crunchy). **Glide**
  slides the pitch from pixel to pixel (a struck sound bends rather than being struck again).
  Then the sliders: **Speed**, how long a column lasts (Blink 1/60 s, Fast 1/30, Mid 1/20,
  Slow 1/12). **Echo**, from Off to Huge. **Ring**: a struck texture rings shorter or longer,
  a held one is cut shorter (dry) or gets a tail. **Volume**, the whole sound's, from the
  loudest down to 40 dB under it: the columns' volumes only set how loud each is next to the
  others. The two icons at the top of the panel act on the whole drawing: **Random** (the die)
  makes one up, **Clear** (the broom) takes the pixels away. Undo and redo are ⌘Z, ⇧⌘Z.
- **Loop**, next to Play (L), plays the sound over and over, as a game can, and goes on as
  you change it. It is how the editor plays, not part of the sound. A loop is as long as the
  drawing, to its last pixel (empty columns at the start are its pause), several times over
  if it is shorter than 2 s and varies. What rings past its end, its ring and its echo, goes
  on into the next time round, as in a room: there is no seam. A line drawn from the first
  column to the last goes round without starting again.

```json
{
  "texture": "retro",
  "grit": "crunchy",
  "pitch": [19, 19, 21, 21, 21, 21, 21, 21, 21],
  "volume": [23, 23, 23, 22, 20, 17, 13, 9, 5]
}
```

The texture, then each setting only when it is not the default (`"speed": "fast"`, `"grit":
"clean"`, `"glide": false`, `"echo": "off"`, `"ring": "normal"`, `"level": 23`, the volume), each column's row up to the
last pixel (`null`: empty), and its volume (0 to 23) only when one is not the loudest.

The engine makes the sound from that file, and it sounds like the music: mono, 16 kHz,
16-bit. It varies a little each time it is made (a struck pitch, noise), so repeats are not
identical. A game has only its own sounds, the ones in its `sounds/` folder. **+** next to
Sounds names a new one and picks what it starts from: empty, or one of 39 presets (coin,
jump, laser, bomb, footstep, water-drop, door-creak, campfire, birdsong, grunt…), each played when pressed. A preset is copied
into the game; the presets themselves are the editor's (`editor/sounds/`).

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

A campfire, an engine, the rain: a sound that goes on is set, as a player's music is, and never
has to be stopped. Any sound can loop, as **Loop** plays it on the Sounds page.

```ts
// actors/campfire.ts
create() { this.looping = sound('campfire') }        // from the fire, until it is removed

// in a script: a boat's motor
this.looping = sound('motor')
yield* this.cross()
this.looping = null

// in a service: rain, everywhere on that player's screen
for (const p of players) p.looping = sound('rain')
```

- **`actor.looping`** is heard as `play(this)` is: from where the actor is, following it, fading
  beyond the edge of the screen, not at all in another map. Removing the actor ends it.
  **`player.looping`** is for that player alone, centered, wherever their screen is.
- Each has one loop, a sound or `null`. Setting the one already looping changes nothing (every
  update is fine); another one, or `null`, fades it out quickly.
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
