# Players and online

## Players

Every player has their own machine and their own screen: one player per machine, at most 8.
Player 1 is the person at the machine running the game; the others join online (see
[Online](#online)). The game has no networking code: a player who joins is simply there.

```ts
// services/game.ts
import { Service, joined, left, screen, spawn, type Script } from 'lucarne'
import Hero from '../actors/hero'

export default class Game extends Service {
  create() {
    this.start(this.welcome())
  }

  *welcome(): Script {
    for (;;) {
      const player = yield* joined()          // the next player who joined
      const hero = spawn(Hero, { x: 40, y: 96 })
      hero.player = player                    // the hero reads player.input
      player.camera.follow(hero)
    }
  }

  ui() {
    screen.text(`P${screen.viewer.number}`, 4, 4, '#f4f4f4')   // each player's own UI
  }
}
```

- `players` lists the players in the game now, by number, player 1 first. A game for one
  player never reads it: `input` and `camera` are player 1's.
- `yield* joined()` waits for the next player who joins and gives them, once (one script
  usually waits, in a loop); `yield* left()` the next who leaves. Player 1 never joins nor
  leaves: they are there from the start (`players[0]`). A player who leaves before the game
  took them from `joined()` is never heard of.
- `game.restart()` keeps the players online: the fresh game sees them join again, in number
  order.
- `player.number` is 1 to 8: the smallest free one when they joined, theirs until they leave.
  `player.id` is who they are, the same each time they play from their machine.
- `player.input` is their buttons and pointers (`x`, `y`, `down`, `pressed`, `pointers`,
  `device`, `hold`), `yield player.press(button)` waits for their press, `yield* player.tap(area)` for
  their tap; `player.camera` what their screen shows; `player.music` what they
  hear (see [Music](music.md#music)); `player.play(sound)` a sound for them alone; `player.volume` how loud
  they hear it all (see [Volume](sounds.md#volume)).
- Each player sees their own screen: the actors near their camera, and `ui()`, drawn once for
  each player. `screen.viewer`, in `draw()` and `ui()`, is the player it is drawn for; an
  actor's `draw()` that reads it is drawn once per player (a marker over your own hero).
  Anywhere else it throws: what the game does never depends on who looks.
- Each player's things are the game's to keep: in its saves, under their id
  (`saves.write(\`player-${player.id}\`, …)`), they are there when that player comes back.

## Online

Playing together online needs no networking code in the game: the host runs the only copy of
the game, and each guest's machine shows what the host sends it (each player's picture, see
[Players](#players)), and sends its buttons back. The guest's machine runs none of the game's code
meanwhile, but what their own actor does by itself ([below](#moving-at-once)): it paints those pictures with its own copy of the game's sprites, fonts, maps,
shaders and `render.ts` (the host sends which maps there are, and the tiles the game changed that the guest sees),
and plays the sounds and music it is told, by name. So joining works at any time, a guest's
bad connection only ever hurts that guest, and a game for one player plays online as it is.

What the engine does not do is the game's screens around it: hosting, a code to give,
joining, saying why a visit ended. Every game wants them differently, so they are its own
code, on these building blocks:

```ts
// services/online.ts: the game's own menu
*host(): Script {
  this.code = yield* net.host()               // 'KXQRA': 5 letters, no I or O, to give to friends
}

*join(code: string): Script {
  try {
    yield* net.join(code)                     // on success, this machine shows the host's game
  } catch (err) {
    this.message = (err as Error).message     // no game with that code, another version, full…
  }
}
```

- `yield* net.host()` opens the game to guests and gives its code, once the meeting point has
  one; guests join as players until the game stops or `net.close()` (the code stops working,
  the players stay). `net.code` is the code while it works: null after `net.close()`, and when
  the meeting point forgot the room (the host's page was hidden a long while). Hosting again
  then gives a new code, and the players online stay.
- `yield* net.join(code)` joins the game hosted under that code: this machine's own game stops,
  and the script never goes on. It throws when it cannot, saying why for a person to read: no
  game with that code, another version of the game (both copies must be the same: code, sprites,
  maps, sounds, songs, instruments and shaders, compared by their files when going online), full (8
  players), or no connection (the host's game did not answer, or the two networks do not let
  the machines connect directly: nothing relays a game). Stopping the script that joins (a
  "cancel" in the game's menu) cancels the join, as does a restart: this machine keeps its game.
- `net.leave(player)` sends a guest away (a "leave" in their menu, which their own UI shows):
  their machine goes back to its own game. A player added with `lucarne.join()` just leaves, one
  who left already is left alone, and player 1 throws: it is the machine running the game.
- A guest hears each sound and song with the picture it goes with, not when it arrived.
- When a visit ends (the host stopped, sent this guest away, or the connection was lost), the
  guest's game starts again from scratch, and `net.ended` says why: `'closed'` (a goodbye) or
  `'lost'` (nothing from the host for 5 seconds, or the connection failed); null when it never
  joined. The guest's saves are its own: a game keeps what a guest carries in the host's saves,
  under their `player.id`. Two windows of one machine (trying a game online at one Mac) share
  its id: the later one to join is told apart as `<id>-2`.
- When the host restarts (`game.restart()`), the guests stay and join again. When the host
  stops, every guest goes back to its own game.
- A guest whose buttons stop coming for a quarter of a second (their page hidden, a failing
  connection) holds nothing: a hero never keeps walking on its own.
- The editor's pause (Esc) on the host stops the game for everyone; the guests stay. The host's
  window must stay visible: a hidden page gets no frames, and the editor pauses it. A guest the
  host hears nothing from for 10 seconds is let go (a hidden guest's page still keeps in touch).

The game goes straight between the two browsers (WebRTC: a reliable channel for hello, goodbye
and whole pictures, one that never resends for the rest of the pictures and the buttons). Each
picture is sent as text, sprites by name, and only what changed since the last one the guest
confirmed (or the last whole one): a few hundred bytes per update for a room with a few actors.
An actor is sent again only when what it draws changes; a shader's values are part of that, so
an effect that plays over time passes when it started and lets the shader count from its `time`
(`shader('flash').with({ since: this.hitAt })`, [Drawing](drawing.md#shaders)), rather than a
value that changes at every update.

### Moving at once

A guest's buttons go to the host, and the picture comes back: with a script that reads
`player.input`, they see their hero move a tenth of a second late. `steer` takes that away:

```ts
// actors/hero.ts
import { Actor, animation, number, sprite, type Controls, type Player } from 'lucarne'

export default class Hero extends Actor.with({ box: sprite('hero').box('solid'), speed: number(1.25) }) {
  body = animation(sprite('hero'))

  join(player: Player) {
    player.camera.follow(this)
    this.steer(player, this.walk)               // the method, without the ()
  }

  walk(controls: Controls) {                    // every update, with that player's buttons
    this.body.play(sprite(controls.x || controls.y ? 'hero-walk' : 'hero'))
    this.move(controls.x * this.speed, controls.y * this.speed)
  }
}
```

The host calls `walk` at every update. A guest's machine also calls it for the hero they steer,
ahead of the host, so it moves the moment they press. **The host decides**: a guest only ever
sends buttons, and the host takes one step of them per update. When it finds the hero elsewhere
(someone pushed it), the guest's screen slides to the right place. So a guest who changes their
copy of the game moves no faster, and goes through no wall.

Their machine draws the hero too, and plays the sounds of `walk`: an attack starts the moment it
is pressed, and the host says what it hit.

```ts
  walk(controls: Controls) {
    if (controls.pressed('west')) {
      this.swing = 12                           // seen and heard at once
      sound('slash').play(this)
    } else if (this.swing > 0) this.swing--
    this.move(controls.x * this.speed, controls.y * this.speed)
  }

  *fight(): Script {                            // a script, on the host only: what it hits
    for (;;) {
      if (this.swing > 0) this.occupy('blade', this.body.sprite.box('blade'))
      for (const s of this.touching(Slime, 'blade', 'hurt')) s.hurtBy(this)
      yield wait()
    }
  }

  draw() {
    screen.sprite(this.body.sprite)
    if (this.swing > 0) screen.sprite(sprite('sword'))
  }
```

- `walk` is what the actor does by itself: it reads `controls` (`x`, `y`, `down`, `pressed`) and the
  actor's own fields, calls `move` or `place`, sets `x`, `y`, `box` and those fields, plays an
  animation or a sound. `mapAt()` and `tileAt()` work (a ladder, ice). Anything else throws, in a
  game for one player too: `find()`, `use()`, `spawn()`, `touching()`, `random()`, `time`. Count time
  in a field.
- The fields a guest's machine gets are numbers, texts, flags, null, lists and objects of them,
  the actor's animations, sprites, and players. Another actor, a signal or a `#private` field is
  not sent: `walk` must not need it.
- `draw()` may read anything on the host. When it reads what a guest's machine does not have
  (`find()`, `use()`, another actor), that guest sees the hero drawn by the host, late, and the
  browser's console says why. Keep what it draws in the actor's fields.
- Hits, coins, doors and what an attack does stay in scripts, which only the host runs: they are
  seen when it answers. So is what is an actor of its own, an arrow or a sword with a file in `actors/`.
- The other actors are seen a moment late: a guest may be hit by what they just dodged.
- A player steers one actor at a time, the last one given (a boat, then the hero again).
  `steer` returns its script: `.stop()` ends it. A frozen actor is not steered.
- Buttons a game holds with `player.input.hold()` (touch controls it draws) steer too, but from the
  host: they are seen late, as everything else.

### What a guest feels

A guest feels the time its buttons take to reach the host and the picture to come back. It
sends a key or a touch the moment it is pressed or let go, and paints the pictures on a
steady clock of its own, just late enough for nearly all of them to be there, so that motion
stays smooth when they arrive unevenly (in the engine, `runtime/net/playout.ts`). A stall of
the connection (Wi-Fi has them every few seconds) is not waited for: the picture before stays
a frame or two longer. The play bar shows the code, the guests and the bytes sent per update;
on a guest, its delay (from its buttons leaving to the picture they made being shown) and
how much of it is waiting for pictures that come unevenly.

The **meeting point** is where a host gets its code and a guest finds the host
(`server/meet.mjs`): only the first messages go through it. There is one, online
(`MEETING_POINT` in the engine's `runtime/net/webrtc.ts`), and every game meets there: in the
editor, with or without the local server, and in web builds, which play with the editor when they hold the
same game. A game never chooses another. Playing online needs the internet, even for two windows
on one computer.
