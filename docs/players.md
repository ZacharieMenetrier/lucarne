# Players and online

## Players

Every player has their own machine and their own screen: one player per machine, at most 8.
Player 1 is the person at the machine running the game; the others join online (see
[Online](#online), and [Making a game play online](online.md) for the steps). The game has no networking code: a player who joins is simply there.

```ts
// services/game.ts
import { Service, joined, left, screen, spawn, type Script } from 'lucarne'
import Hero from '../actors/hero'

export default class Game extends Service {
  heroes = new Map<number, Hero>()

  create() {
    this.start(this.welcome())
    this.start(this.goodbye())
  }

  *welcome(): Script {
    for (;;) {
      const player = yield* joined()          // everyone joins here: player 1 first
      const hero = spawn(Hero, { x: 40, y: 96 })
      hero.player = player                    // theirs: its control() gets their buttons
      player.camera.follow(hero)
      this.heroes.set(player.number, hero)
    }
  }

  *goodbye(): Script {
    for (;;) {
      const player = yield* left()
      this.heroes.get(player.number)?.remove()
      this.heroes.delete(player.number)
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
  usually waits, in a loop); `yield* left()` the next who leaves. **Everyone joins**: the
  player at this machine when the game starts (player 1, also in `players[0]` from the
  start), then each one who comes online. So a game welcomes every player in one place. A
  player who leaves before the game took them from `joined()` is never heard of.
- `game.restart()` keeps the players online: the fresh game sees everyone join again, in
  number order.
- `player.number` is 1 to 8: the smallest free one when they joined, theirs until they leave.
  `player.id` is who they are, the same each time they play from their machine (on a guest's
  machine, another player's is a name the server made up for them: the real one stays with
  the server, which keeps their things under it).
  `player.remote` says whether they play from another machine: false for the one at the
  machine that runs the game, the one its own menus are for.
- `player.input` is their buttons and pointers (`x`, `y`, `down`, `pressed`, `pointers`,
  `device`, `hold`, `rumble`), `yield player.press(button)` waits for their press, `yield* player.tap(area)` for
  their tap; `player.camera` what their screen shows; `player.music` what they
  hear (see [Music](music.md#music)); `player.play(sound)` a sound for them alone, `player.loop(sound)` one over and over (see [Loops](sounds.md#loops)); `player.volume` how loud
  they hear it all (see [Volume](sounds.md#volume)).
- Each player sees their own screen: the actors near their camera, and `ui()`, drawn once for
  each player. `screen.viewer`, in `draw()` and `ui()`, is the player it is drawn for; an
  actor's `draw()` that reads it is drawn once per player (a marker over your own hero).
  Anywhere else it throws: what the game does never depends on who looks.
- `player.text('new-game')` is a text of the game in the language they read, `player.language`
  (see [Texts](texts.md)).
- Each player's things are the game's to keep: in its saves, under their id
  (`saves.write(\`player-${player.id}\`, …)`), they are there when that player comes back.

## A player's own actors: `control()`

An actor belongs to a player once `actor.player = player`. If it has a `control(input)`
method, the engine calls it every update, before the scripts, with that player's input:

```ts
// actors/hero.ts
import { Actor, screen, sound, spawn, type Input } from 'lucarne'
import Bullet from './bullet'

export default class Hero extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 8 } }) {
  hp = 3
  reload = 0
  facing = 1

  control(input: Input) {
    if (input.x) this.facing = Math.sign(input.x)
    this.move(input.x * 2, input.y * 2)
    if (this.reload > 0) this.reload--
    else if (input.down('south')) {
      this.reload = 8
      spawn(Bullet, { x: this.x, y: this.y, vx: this.facing * 5 })   // the player's too
      sound('shot').play(this)
    }
  }

  draw() {
    screen.rect(-4, -4, 8, 8, '#41a6f6')
  }
}
```

Online, this is what makes a player's own hero answer at once, whatever their connection:
their machine runs `control()` the moment a button is pressed, without waiting for the
server (see [Online](#online)). Alone, it is simply where a hero's buttons are read. Write
what a player does with their buttons there, and everything else in scripts, as ever.

- It runs once per update for each actor of each player, in creation order, before any script
  wakes. It gets the player's `input` (the same as `this.player.input`).
- **What it needs to remember is in fields**, counted in updates: a reload, a dash under way,
  a jump's speed. It cannot wait (`yield`): what a press starts over time is a counter it
  steps, or a script it starts (`this.start(…)`), which then runs on the server alone.
- An actor spawned inside `control()` belongs to the same player, and has its own `control()`
  run from the next update (a bullet flies by its `control()`).
- `random()` inside `control()` gives the same numbers on the server and on the player's
  machine.
- It may change anything: other actors (a hit: `enemy.hurt()`), services (a score), tiles. The
  server's is what counts; the player's machine shows its own guess until the server's answer
  comes, a moment later.
- When its player leaves, the actor goes on with nothing held: a bullet in the air lands. The game removes what should go with them, in `left()`.
- Leave `control()` out, and the actor still plays online: it moves when the server says so,
  a moment after the button.

## Online

One machine is the **server**: it runs the game, every script and every rule, and decides
everything. Each other player's machine has a copy of the part of the world they see, kept
up to date by the server, draws it itself, and sends its buttons. A game needs no networking
code, and a game for one player plays online as it is.

A player never waits for the server to see what they do. Their machine runs the `control()`
of their own actors at once, with the buttons just pressed (a guess), and the server runs the
same `control()` with the same buttons when they arrive. Nearly always the two agree, and
nothing shows. When they do not (another player pushed them, a wall the server moved), the
server's word wins: the player's machine starts again from it and plays its latest buttons
again, and their hero is where it should be within an update or two, moved there in one step.

What follows from it, for the game's code:

- **Scripts run on the server only.** On a player's machine, `create()` never runs and no
  script does: actors and services are copies, their fields set to what the server has.
  `draw()` and `ui()` run there, reading those fields, and `control()` for the player's own.
- **What the screen shows is in fields**: of the actors (their header's values, their plain
  fields) and of the services. Numbers, text, booleans, lists, plain objects, `Map` and `Set`,
  other actors, services, players, sprites, animations, sounds and songs, objects of the game's
  own classes: all are sent. A signal, a script's handle or a function stays as the copy made
  it. A field that holds itself (a loop of objects) stops the game, naming the field.
- **A `#private` field never leaves the server**: the cards in another player's hand, where
  the treasure is. A player's machine cannot show what it was never sent.
- **Each player is sent what is near their screen**: the actors around their camera, their
  own, and the ones a field or a service names (a scoreboard's list). So the size of the world
  costs nothing, and a player's machine knows nothing of what is far away.
- **An actor players see is a file of `actors/`**: their machine makes its copy from the
  class of that name. A class of `code/` is fine as the one an actor extends.
- **Hits are judged as the player saw them.** A player's screen shows the others a moment in
  the past (the time the server's word takes to come). While their `control()` runs on the
  server, the others are where that player's screen showed them when they pressed: a shot that
  hit on their screen hits. Nothing to write: `touching()`, `actorsIn()` and positions read so.
  One that `control()` pushes meanwhile (a knockback) is pushed as much from where it really is.
- **A sound played in `control()`** is heard by that player at once, and once.
- **Nobody cheats by sending faster.** The server runs each player's buttons once, one
  message per update of time, and counts them itself (`random()` in `control()` is seeded by
  that count, never by a number the guest chose). A player whose buttons stop coming for a
  quarter of a second (their page hidden, a failing connection) holds nothing, and what is
  theirs goes on with nothing held: a hero never keeps walking on its own, a bullet never
  hangs in the air.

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
    yield* net.join(code)                     // on success, this machine shows the server's game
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
- `yield* net.servers()` gives the [servers](#a-server-with-nobody-at-it) of this game that
  are up, as `{ code, players }`, the fullest first: a game lists them in its own menu or
  joins one by itself, with no code to type. A game a player hosts is never listed.
- `yield* net.join(code)` joins the game hosted under that code: this machine's own game stops,
  and the script never goes on. It throws when it cannot, saying why for a person to read: no
  game with that code, another version of the game (both copies must be the same: code, sprites,
  maps, sounds, songs, instruments and shaders, compared by their files when going online), full (8
  players), or no connection (the server did not answer, or the two networks do not let
  the machines connect directly: nothing relays a game). Stopping the script that joins (a
  "cancel" in the game's menu) cancels the join, as does a restart: this machine keeps its game.
- `net.leave(player)` sends a guest away (a "leave" in their menu, which their own UI shows):
  their machine goes back to its own game. A player added with `lucarne.join()` just leaves, one
  who left already is left alone, and player 1 throws: it is the machine running the game.
- A guest hears each sound and song with the moment of the game it goes with, not when it arrived.
- When a visit ends (the server stopped, sent this guest away, or the connection was lost), the
  guest's game starts again from scratch, and `net.ended` says why: `'closed'` (a goodbye) or
  `'lost'` (nothing from the server for 5 seconds, or the connection failed); null when it never
  joined. The guest's saves are its own: a game keeps what a guest carries in the server's saves,
  under their `player.id`. Two windows of one machine (trying a game online at one computer) share
  its id: the later one to join is told apart as `<id>-2`.
- When the server restarts the game (`game.restart()`), the guests stay and join again. When
  it stops, every guest goes back to its own game.
- The editor's pause (Esc) on the host stops the game for everyone; the guests stay. The host's
  window must stay visible: a hidden page gets no frames, and the editor pauses it. A guest the
  server hears nothing from for 10 seconds is let go (a hidden guest's page still keeps in touch).

### A server with nobody at it

`lucarne host` runs a game as a server with no player of its own and no window, open from
its first update, until it is stopped: a game that is there day and night.

```bash
lucarne host ../my-game
#   Players join with the code HKMRWTBXCQPN
#   2 playing
```

- It prints the code players join with (`net.join(code)`, from the game's web build or from
  the editor's Play, with the same files), and how many play. The code is 12 letters and the
  server's for good: the same at every run on that computer, and nobody else's even while
  the server is down, so a game may have it written in its code. `net.servers()` finds the
  server with no code at all. It runs the game in a browser
  without a window: the computer needs Chrome, Edge or Chromium. The game's saves stay from
  one run to the next.
- `players` is empty when the game starts: the first to join is player 1, and they may leave
  (`net.leave` takes them too). `net.code` is the code once the room is open; the game never
  calls `net.host()`.
- A game made for it welcomes every player in `joined()`, as above, and shows its own menus
  to the player who is not `remote`: here, nobody.
- It stays up: when the game stops with an error, the browser exits or the page no longer
  answers, it says why and starts the game again (a little later each time it fails in a
  row). The players go back to their own game, and join again under the same code.
- Nothing relays a game, so the players' networks must let them reach that computer directly
  (as with any host).

### What goes over the network

The game goes straight between the two machines (WebRTC: a reliable channel for hello, goodbye
and each player's first snapshot, one that never resends for the snapshots after it and the
buttons). After each update the server sends each player a snapshot of what they see, as text,
and only what changed since the last one that player confirmed: an actor standing still costs
nothing, one that moves a few bytes, a field that changes only what changed in it; long
messages are deflated. A room with a few players shooting is a few hundred bytes per update.

A player's machine shows two times at once. Its own actors are shown now: the server's last
word, with the buttons since played again. The others are shown on a steady clock of its own,
just late enough for nearly all snapshots to be there, so that their motion stays smooth when
snapshots arrive unevenly or are lost (in the engine, `runtime/net/playout.ts`). Each message
of buttons carries the ones before it again: one lost on the way is in the next. The server
keeps a button or two of each player in hand, more while their line comes in bursts, so that
the others see them move evenly; and a guest whose clock is not quite the server's is eased
onto its pace. A guest sends only the buttons it holds: the server takes nothing else from it,
and passes over messages that are too long, too many, or not buttons.

The play bar shows the code, the guests and the bytes sent per update; on a guest, its ping
(from its buttons leaving to the server's answer to them), how many updates ahead it shows its
own player, and how long it waits for snapshots that come unevenly.

The **meeting point** is where a server gets its code and a guest finds it
(`server/meet.mjs`): only the first messages go through it. There is one, online
(`MEETING_POINT` in the engine's `runtime/net/webrtc.ts`), and every game meets there: in the
editor, with or without the local server, and in web builds, which play with the editor when they hold the
same game. A game never chooses another. Playing online needs the internet, even for two windows
on one computer.
