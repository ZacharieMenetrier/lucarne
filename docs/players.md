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
      const hero = spawn(Hero, { x: 40, y: 96, player })   // theirs: it reads this.player.input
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

## A player's own actors

An actor belongs to a player when it is spawned with one, `spawn(Hero, { x, y, player })`,
and for good: `actor.player` is that player, on every machine (`null` for the others). It is
an ordinary actor, which reads their buttons in its scripts:

```ts
// actors/hero.ts
import { Actor, screen, sound, spawn, wait, type Script } from 'lucarne'
import Bullet from './bullet'

export default class Hero extends Actor.with({ box: { x: -4, y: -4, width: 8, height: 8 } }) {
  hp = 3
  facing = 1

  create() {
    this.start(this.play())
  }

  *play(): Script {
    for (;;) {
      const input = this.player!.input
      if (input.x) this.facing = Math.sign(input.x)
      this.move(input.x * 2, input.y * 2)
      if (input.pressed('south')) {
        spawn(Bullet, { x: this.x, y: this.y, vx: this.facing * 5 })
        sound('shot').play(this)
      }
      yield wait()
    }
  }

  /** Asked by what hits it (see below). */
  hurt(by: number) {
    this.hp -= by
  }

  draw() {
    screen.rect(-4, -4, 8, 8, '#41a6f6')
  }
}
```

Alone, that is all there is to it. Online, it is what makes a player's own hero answer at
once, whatever their connection: the actor **lives on that player's machine** (see
[Online](#online)).

## Online

One machine is the **server**: it runs the game, its services and everything that is nobody's
(enemies, doors, pickups). **A player's own actors live on that player's machine**: the
server spawns them, their machine runs their `create()` and their scripts, with the buttons
just pressed, and everything they spawn lives there too. Each machine has a **copy** of what
lives elsewhere, kept up to date from where it lives, a moment late, and draws it itself. A
game for one player plays online as it is, all of it on the server.

So a player never waits to see what they do, and nothing is ever put right afterwards: their
hero is where their machine says. The rule that comes with it:

> Read everything. Change only what lives on your machine. To change the rest, ask it.

```ts
ask(monster).hurt(2)                               // runs monster.hurt(2) where the monster lives
const opened = yield* ask(door).open(this.key)     // and waits for what it returned
yield* ask(hero).stunned(30)                       // a script: started as the hero's own, waited to its end
ask(use(Game)).scored(this.player!.number)         // a service lives on the server
```

- **`ask(thing).method(...args)`** calls a method of the game's own (not the engine's
  `move`, `remove`…) on an actor or a service, on the machine it lives on. When it lives
  here, the method is called at once, as `thing.method()` would be: the same code is right
  alone and online, whoever runs it.
- **The answer** is what the method returned: wait for it with `yield*` in a script (one way
  there and back on the line), or go on without it. A thing that is gone, or whose player
  left meanwhile, answers `undefined`.
- **What can be given and returned**: what fields can hold (below), but no function, signal
  or script. An actor arrives as that machine's copy of it, or the actor itself.
- **Questions arrive once, in the order asked**, whatever the line loses; a player's question
  to another player's actor goes through the server.
- **Changing a copy stops the game**, at the line that did it, naming where the actor lives:
  `move`, `place`, `remove`, `start`, setting `x`, `y`, `box` or `layer`. A plain field
  written on a copy cannot be seen: it is undone by the next word from the actor's machine.
- **What the server spawns for a player is set up by the actor itself**, in its `create()`,
  from `this.player`: on the server it is a copy from the start.

What else follows, for the game's code:

- **Where scripts run.** A service's, and those of actors that are nobody's: on the server. A
  player's own actors': on their machine. On a copy, `create()` never runs and no script
  does: its fields are set to what its machine has, and `draw()` and `ui()` read them.
- **What the screen shows is in fields**: of the actors (their header's values, their plain
  fields) and of the services. Numbers, text, booleans, lists, plain objects, `Map` and `Set`,
  other actors, services, players, sprites, animations, sounds and songs, objects of the game's
  own classes: all are sent. A signal, a script's handle or a function stays as the copy made
  it. A field that holds itself (a loop of objects) stops the game, naming the field.
- **A `#private` field never leaves its machine**: the cards in another player's hand, where
  the treasure is. A machine cannot show what it was never sent.
- **Each player is sent what is near their screen**: the actors around their camera, and the
  ones a field or a service names (a scoreboard's list). So the size of the world costs
  nothing, and a player's machine knows nothing of what is far away.
- **An actor players see is a file of `actors/`**: each machine makes its copy from the
  class of that name. A class of `code/` is fine as the one an actor extends.
- **Hits are judged where the bullet lives**, against what that player sees: a shot that hit
  on their screen asks the target, which decides at home (it may be dead or safe by then).
- **A sound a player's actor plays** is heard by that player at once, and by the others when
  the server hears of it.
- **Every player's buttons are on the server too** (`player.input`, a moment late): a
  service's menu reads them there. A player whose machine goes silent for a quarter of a
  second (their page hidden, a failing connection) holds nothing there, and their actors
  stand where they were.
- **When a player leaves**, their actors and what those spawned go with them.
- **Online is for friends.** A player's machine says where its own actors are and what they
  hit, and nothing checks it. The server never takes from a player what lives elsewhere; keep
  there what the game must be able to trust (the score, who won).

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
