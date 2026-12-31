# Making a game play online

How to take a game online and keep it good there, in the order you meet things: the three
things the game's code needs, the screens it writes, a server that is always up, how to try it
on a bad connection at one computer, and what to look at when something is off.
[Players and online](players.md) is the reference for every word used here.

## The idea, in four lines

- One machine is the **server**. It runs the game, every script and every rule, and decides.
- Every other player's machine gets a copy of what is near their screen and draws it.
- A player's own actors answer **at once**: their machine runs `control()` with the buttons
  just pressed, a guess; the server runs the same code with the same buttons and has the last
  word.
- The game has no networking code. A game for one player plays online as it is; the three
  things below are what makes it play *well*.

## 1. Welcome every player in one place

```ts
// services/game.ts
*welcome(): Script {
  for (;;) {
    const player = yield* joined()        // player 1 first, then each one who comes online
    const hero = spawn(Hero, { x: 40, y: 96 })
    hero.player = player                  // theirs
    player.camera.follow(hero)
    this.heroes.set(player.number, hero)  // a field: a Map of the service
  }
}

*goodbye(): Script {
  for (;;) {
    const player = yield* left()
    this.heroes.get(player.number)?.remove()
    this.heroes.delete(player.number)
  }
}
```

Never build the first hero in `create()` and the others elsewhere: `joined()` gives everyone,
the player at this machine included. Then the game is right alone, with guests, after
`game.restart()`, and under [`lucarne host`](#a-server-that-is-always-up), where nobody is
player 1 at the start.

## 2. Read a player's buttons in `control()`

```ts
// actors/hero.ts
control(input: Input) {
  this.move(input.x * 2, input.y * 2)
  if (this.reload > 0) this.reload--
  else if (input.down('south')) {
    this.reload = 8
    spawn(Bullet, { x: this.x, y: this.y, vx: this.facing * 5 })
    sound('shot').play(this)
  }
}
```

This is the one habit that matters. What is in `control()` happens on the player's screen the
frame they press, at any ping; what is in a script happens when the server's answer comes
back.

| Put in `control()` | Leave in scripts |
| --- | --- |
| Moving, jumping, dashing, aiming | Enemies, waves, timers of the round |
| Firing, and the bullet's own flight (its `control()`) | Scores, rounds, who won |
| The sound and the flash of one's own shot | Spawning what nobody's button made |
| Counters a press starts (`reload`, `dashing`) | Anything that waits (`yield`) |

Rules of thumb:

- **Remember in fields, count in updates.** `control()` cannot `yield`. A dash is
  `this.dashing = 8` and a line that counts it down.
- **Read nothing but fields and `input`.** The player's machine replays `control()` from the
  server's last word; whatever it reads must have come from there. A variable at the top of a
  file, or something a script keeps in a local, is not sent.
- **An actor spawned in `control()` is the same player's**, appears at once on their screen,
  and has its own `control()` run from the next update.
- **`random()` is safe there**: the same numbers on both machines.
- **A hit may be judged there** (`enemy.hurt()`). The player's screen shows the guess; the
  server's is what counts, and it judges the others where that player saw them when they
  pressed (nothing to write).
- **A player who leaves** holds nothing from then on, and their actors go on: a bullet in the
  air lands. Remove what should go with them in `left()`.

## 3. Keep what the screen shows in fields

A guest's machine never runs `create()` or a script. It has copies of the actors and services
with their fields set by the server, and runs `draw()` and `ui()` on them. So:

- What `draw()` and `ui()` read is a **field** of an actor or a service (numbers, text, lists,
  objects, `Map`, `Set`, other actors, players, sprites, sounds…).
- A **`#private` field never leaves the server**: another player's hand, where the treasure is.
- A player is sent the actors **near their camera**, their own, and the ones a field names. A
  scoreboard that must show everyone keeps them in a field (`this.fighters = [...]`).
- An actor a player sees is a file of `actors/`.

The quick check: play as a guest (below). Anything missing or frozen on the guest's screen is
read from somewhere that is not a field.

## The game's own screens

Hosting, the code, joining and why a visit ended are the game's menus, on four building
blocks:

```ts
*host(): Script {
  this.code = yield* net.host()            // 'KXQRA': show it, friends type it
}

*join(code: string): Script {
  try {
    yield* net.join(code)                  // on success this machine shows the server's game
  } catch (err) {
    this.message = (err as Error).message  // written for a person: show it as it is
  }
}

create() {
  if (net.ended === 'lost') this.message = 'The connection was lost'
}
```

- Show these menus to the player who is not `remote` (`screen.viewer.remote` in `ui()`): a
  guest cannot host from inside someone else's game.
- `net.code` is the code while it works, `net.close()` stops newcomers, `net.leave(player)`
  sends one away.
- After a visit ends, the guest's own game starts again from scratch; `net.ended` says why
  (`'closed'`, `'lost'`).

## A server that is always up

```bash
lucarne host ../my-game
#   Players join with the code HKMRWTBXCQPN
#   2 playing
```

The game runs with no window and no player of its own, open from its first update. Players
join from the game's web build (or from Play), built from the same files, and need no code
to type. The game finds the server:

```ts
*play(): Script {
  const servers = yield* net.servers()     // [{ code, players }], the fullest first
  if (servers.length) yield* net.join(servers[0].code)
  else this.message = 'No server is up'
}
```

- `net.servers()` gives every server of this game that is up (anyone's `lucarne host` of the
  same files), with how many play there as of a few seconds ago. List them in a menu of the
  game's own, or join one without asking. A game a player hosts is never in the list: only
  its code leads to it.
- **A server keeps its code for good**: 12 letters, the same at every run on that computer.
  To send every player to one server of your own, whoever else hosts the game, write its code
  in the game: `yield* net.join('HKMRWTBXCQPN')`. Nobody else can open a room under that
  code, also while the server is down (the join then says there is no game with it).

- The computer needs Chrome, Edge or Chromium.
- `players` starts empty and the game never calls `net.host()`. A game that follows step 1
  needs nothing else.
- **It stays up.** If the game stops with an error, the browser dies or the page freezes, the
  reason is printed and the game starts again, by itself, a little later each time it fails
  in a row. The players are sent back to their own game.
- **After a restart the code is the same**, and the players join again with it. Saves stay.
- The code comes from a key kept in `~/.lucarne/host/<game>/key`. Copy that file to move the
  server to another computer with its code; delete it for a new code.
- Nothing relays a game: the players' networks must let them reach that computer directly, as
  with any host. A home computer behind an ordinary router is usually fine; some company and
  mobile networks are not.

## Trying it at one computer

Two windows of Play are two players: host in one, join in the other with the code. Playing
online needs the internet even so (the two windows meet at the meeting point).

Then make the line bad, in either window's console:

```js
lucarne.line({ latency: 80, jitter: 30, loss: 0.1 })   // each message 80 ms late, ±30, 1 in 10 lost
lucarne.line(null)                                      // the real line again
lucarne.online()   // { role: 'guest', ping: 212, ahead: 13, behind: 34, bytes: 190, … }
```

`latency` is one way and applies to what this window sends: set it in both windows, and a
press comes back after about twice the number, plus the wait for uneven snapshots. The play
bar shows the same figures.

| To feel | Set in both windows |
| --- | --- |
| The same town | `{ latency: 10 }` |
| Across a continent | `{ latency: 40, jitter: 10 }` |
| Across an ocean | `{ latency: 90, jitter: 20, loss: 0.02 }` |
| Bad Wi-Fi | `{ latency: 40, jitter: 40, loss: 0.1 }` |
| The worst worth playing | `{ latency: 150, jitter: 50, loss: 0.05 }` |

What to look for, as the guest:

1. **Your own hero** moves the frame you press, at every setting. If it waits, that code is in
   a script, not in `control()`.
2. **Your own shots** appear at once and do not appear twice. If a second one pops up a
   moment later, the bullet was spawned by a script the press started.
3. **Your hero never slides back** when nothing touched it. If it does, `control()` reads
   something that is not a field (see step 2).
4. **The others** move evenly, a little late. That lateness is `behind` plus the line.
5. **Everything is there**: the HUD, the scores, the far end of a scoreboard (step 3).

From a script, the same in two browser pages: [Testing a game](testing.md), and for the engine
itself the [online-test skill](../.agents/skills/online-test/SKILL.md).

## When something is off

| What you see | Why | What to do |
| --- | --- | --- |
| My hero answers late online | Its buttons are read in a script | Move it to `control()` |
| My hero snaps back now and then | `control()` reads a local, a file-level variable, or `time` a script set | Keep it in a field of the actor or a service |
| A shot shows twice, or late | Spawned by a script | Spawn it in `control()` |
| A thing is missing on the guest's screen | Not a field, `#private`, or far from their camera and named by no field | Make it a field; name far actors in a service's field |
| The guest stops: "…reading 'x' of null" in `ui()` | The code assumes an actor that this player is not sent | Read through a field that names it, or guard the `null` |
| A sound plays late for the one who made it | Played by a script | Play it in `control()` |
| "No game with that code" | Mistyped, the host closed, or the server is down | Read the code again from the host; start the server |
| `net.servers()` is empty though a server runs | The server runs other files than this copy of the game | Build and host from the same files |
| "Another version of the game" | The two copies differ in some file | Build and host from the same files |
| "No connection" | The two networks do not let the machines connect directly | Host from another network; nothing relays a game |
| The host's game freezes for everyone | The host's window is hidden: a hidden page gets no frames | Keep it visible, or use `lucarne host` |
| `ahead` is large (20+) | High ping: the guest replays that many updates per frame | Keep `control()` cheap; nothing else to do |

## What the engine takes care of

Nothing here needs code, and none of it is configurable. It is listed so that you know what
you do not have to build.

- **Lost and late messages.** Buttons are sent again with the next ones; a snapshot is the
  difference from the last one the guest confirmed, so a lost one costs nothing after it.
- **Uneven lines.** The others are shown on a steady clock a little behind, as late as the
  line is uneven and no more; a snapshot that never came is bridged, so what moves keeps its
  pace. The server keeps a few of each player's buttons in hand, more when their line comes in
  bursts and fewer again when it settles.
- **Clocks that differ.** A guest whose display runs a little fast or slow is eased onto the
  server's pace, a frame at a time.
- **A hidden or frozen page.** A guest silent for a quarter of a second holds nothing (a hero
  never walks on by itself, a bullet of theirs lands), and what it sends in a rush when it
  is back is not played late; after 10 seconds it is let go. A guest that hears nothing for 5
  seconds goes back to its own game with `net.ended === 'lost'`.
- **Hits as the shooter saw them**, up to a quarter of a second back.
- **Cheating by the wire.** A guest sends only which buttons it holds. The server runs them
  once each, one per update of time, numbers them itself (so a guest cannot pick its luck in
  `random()`), ignores messages that are too long, too many or not buttons, looks back for a
  hit no further than that guest's screen can be behind, and never takes a position, a hit or
  a field from a guest. Other players' ids stay on the server. What a guest was not
  sent (`#private`, far away) it cannot show, whatever its code.
- **Size.** Each player is sent what is near them, and only what changed: a few hundred bytes
  per update for a few players shooting, deflated when long.

## Limits

- 8 players, one per machine.
- Nothing relays a game: both ends must be reachable directly (see above).
- The host is the server: when it stops, the game stops for everyone. For a game that must
  outlive its players, `lucarne host`.
- The meeting point is one, online, for every game; only the first messages go through it.
- A guest's own actors are guessed; the rest of the world is shown a moment late. A game where
  two players' actors push each other at high speed will show small corrections at high ping:
  that is the price of answering at once.
