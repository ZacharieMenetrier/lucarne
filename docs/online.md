# Making a game play online

How to take a game online and keep it good there, in the order you meet things: the four
things the game's code needs, the screens it writes, a server that is always up, how to try it
on a bad connection at one computer, and what to look at when something is off.
[Players and online](players.md) is the reference for every word used here.

## The idea, in five lines

- One machine is the **server**. It runs the game: its services, its enemies, its rules.
- Every actor **lives on one machine**. A player's own actors live on that player's machine,
  with their ordinary scripts: they answer the frame a button is pressed, at any ping.
  Everything else lives on the server.
- Every machine has a **copy** of what lives elsewhere, a moment late, and draws it.
- You can read everything, and you change only what lives with you. To change something that
  lives elsewhere you **ask** it: `ask(monster).hurt(2)`, and it deals with it at home.
- Nothing checks what a player's machine says of its own actors: online is for playing with
  friends.

A game for one player plays online as it is, all of it on the server. The four things below
are what makes it play *well*.

## 1. Welcome every player in one place

```ts
// services/game.ts
*welcome(): Script {
  for (;;) {
    const player = yield* joined()        // player 1 first, then each one who comes online
    const hero = spawn(Hero, { x: 40, y: 96, player })   // theirs: it lives on their machine
    player.camera.follow(hero)
    this.heroes.set(player.number, hero)  // a field: a Map of the service
  }
}

*goodbye(): Script {
  for (;;) {
    const player = yield* left()
    this.heroes.delete(player.number)     // their actors left with them
  }
}
```

Never build the first hero in `create()` and the others elsewhere: `joined()` gives everyone,
the player at this machine included. Then the game is right alone, with guests, after
`game.restart()`, and under [`lucarne host`](#a-server-that-is-always-up), where nobody is
player 1 at the start.

`player` is given at `spawn`, for good. For a player on another machine, the server keeps a
copy and that player's machine builds the actor: its `create()` and its scripts run there.
So the hero sets itself up in its own `create()`, from `this.player`; what the server writes
on it after `spawn` would be written on a copy.

## 2. A player's actor is an ordinary actor, on their machine

```ts
// actors/hero.ts
create() {
  this.tint = COLORS[this.player!.number - 1]
  this.start(this.play())
}

*play(): Script {
  for (;;) {
    const input = this.player!.input
    this.move(input.x * 2, input.y * 2)
    if (input.pressed('south')) {
      spawn(Bullet, { x: this.x, y: this.y, vx: this.facing * 5 })   // lives here too
      sound('shot').play(this)                                       // heard here at once
    }
    if (input.pressed('east')) yield* this.dash()                    // scripts wait as ever
    yield wait()
  }
}
```

Nothing special: scripts, `yield`, locals, `random()`. It runs on the player's machine, so it
answers at once, and the server and the other players see it a moment later.

- **What it spawns lives on the same machine**: a bullet flies there, by its own script, and
  the others see it.
- **A sound it plays** is heard there at once, and by the others when they see it.
- **It reads everything**: the monsters, the other players, the services. They are copies, a
  moment old.
- **It changes only itself and what it spawned.** Moving, placing or removing a copy, or
  starting a script on one, stops the game and says what to do instead. A plain field written
  on a copy is not noticed: it is lost at the next word from where the actor lives.
- **When its player leaves**, it goes with them, and so does everything it spawned.

## 3. Ask what lives elsewhere

```ts
// actors/bullet.ts: it lives on the machine that shot it
for (const monster of this.touching(Monster)) {
  ask(monster).hurt(2)                    // runs monster.hurt(2) on the server, where it lives
  this.remove()
}

// actors/monster.ts: on the server
hurt(by: number) {
  this.hp -= by
  if (this.hp <= 0) this.remove()
}
```

`ask(thing).method(...)` calls one of the game's own methods of an actor or a service **where
it lives**. When it lives here, it is called at once, as `thing.method(...)` would be, so the
same line is right alone, on the server and on a player's machine.

- **An answer is waited for** with `yield*`: `const opened = yield* ask(door).open(this.key)`.
  The script goes on when the answer is back (the line's way there and back). Without
  `yield*`, the script goes on at once.
- **A script can be asked**: `yield* ask(hero).stunned(30)` starts `*stunned()` as the hero's
  own script, and answers when it ends.
- **What is sent**: numbers, text, lists, objects, actors, players, sprites and sounds. An
  actor given arrives as that machine's own copy of it (or the real one).
- **A thing that is gone** answers `undefined`; so does a player who left meanwhile.
- **The server is asked like anything else**: `ask(use(Game)).scored(this.player!.number)`.
  Scores, rounds and who won stay in a service, on the server.
- A question arrives once, in the order asked, whatever the line loses.

Who is hurt decides: a bullet asks, the monster takes the hit or not (it was already dead, it
was safe). What a bullet sees is a copy a moment old, as its player saw it on their screen.

## 4. Keep what the screen shows in fields

A machine runs `draw()` and `ui()` on its copies, whose fields are set from where each actor
lives. So:

- What `draw()` and `ui()` read is a **field** of an actor or a service (numbers, text, lists,
  objects, `Map`, `Set`, other actors, players, sprites, sounds…). A local of a script is not
  sent: what the others must see of a dash is a field (`this.dashing = 8`).
- A **`#private` field never leaves its machine**: another player's hand, where the treasure is.
- A player is sent the actors **near their camera**, and the ones a field names. A
  scoreboard that must show everyone keeps them in a field (`this.fighters = [...]`).
- An actor a player sees is a file of `actors/`.
- **Services run on the server**: their scripts, the menus they show, what they do with a
  player's buttons (`player.input` is there for every player, a moment late).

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
lucarne.online()   // { role: 'guest', ping: 212, behind: 34, bytes: 190, … }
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

1. **Your own hero** moves the frame you press, at every setting. If it waits, it was not
   spawned with `player` (step 1), or its buttons are read by a service.
2. **Your own shots** appear at once, once.
3. **What you hit** reacts after the line's way there and back: that is the question and its
   effect coming home. Show the hit at once yourself (the bullet's own sparks) if it matters.
4. **The others** move evenly, a little late. That lateness is `behind` plus the line.
5. **Everything is there**: the HUD, the scores, the far end of a scoreboard (step 4).

From a script, the same in two browser pages: [Testing a game](testing.md), and for the engine
itself the [online-test skill](../.agents/skills/online-test/SKILL.md).

## When something is off

| What you see | Why | What to do |
| --- | --- | --- |
| My hero answers late online | It lives on the server: spawned without `player`, or moved by a service | `spawn(Hero, { x, y, player })`, and move it in its own script |
| "…lives on the server: here it is a copy" | A script changed an actor that lives elsewhere | `ask(actor).method()`, and change it in that method |
| "…lives on player 2's machine" on the server | The server set up a player's actor after `spawn` | Let it set itself up in `create()`, or `ask` it |
| A field I set on an actor does not stay | It was written on a copy | `ask` the actor to set it |
| A hit does nothing | The method asked returned early (dead, safe), or the target was gone | Decide in the method, where the actor lives |
| A thing is missing on the guest's screen | Not a field, `#private`, or far from their camera and named by no field | Make it a field; name far actors in a service's field |
| The guest stops: "…reading 'x' of null" in `ui()` | The code assumes an actor that this player is not sent | Read through a field that names it, or guard the `null` |
| A sound plays late for the one who made it | Played by the server (a service, a monster) | Play it from the player's own actor |
| "No game with that code" | Mistyped, the host closed, or the server is down | Read the code again from the host; start the server |
| `net.servers()` is empty though a server runs | The server runs other files than this copy of the game | Build and host from the same files |
| "Another version of the game" | The two copies differ in some file | Build and host from the same files |
| "No connection" | The two networks do not let the machines connect directly | Host from another network; nothing relays a game |
| The host's game freezes for everyone | The host's window is hidden: a hidden page gets no frames | Keep it visible, or use `lucarne host` |

## What the engine takes care of

Nothing here needs code, and none of it is configurable. It is listed so that you know what
you do not have to build.

- **Lost and late messages.** What a machine says of its actors is the difference from what
  the other confirmed, so a lost message costs nothing after it; questions and answers are
  numbered and sent again until confirmed, and run once.
- **Uneven lines.** The others are shown on a steady clock a little behind, as late as the
  line is uneven and no more; a snapshot that never came is bridged, so what moves keeps its
  pace. The server keeps a few of each player's buttons in hand, more when their line comes in
  bursts and fewer again when it settles.
- **Clocks that differ.** A guest whose display runs a little fast or slow is eased onto the
  server's pace, a frame at a time.
- **A hidden or frozen page.** A guest silent for a quarter of a second holds no button and
  its actors stand where they were; after 10 seconds it is let go. A guest that hears nothing
  for 5 seconds goes back to its own game with `net.ended === 'lost'`.
- **One number per actor**, the same on every machine, whoever spawned it.
- **What a guest may say.** Only its own actors: the server never takes from a guest the
  state of an actor that lives elsewhere, ignores messages that are too long, too many or
  malformed, and runs a question only on a method of the game's own. What its own actors are
  and where, it takes as said (see Limits). Other players' ids stay on the server. What a
  guest was not sent (`#private`, far away) it cannot show, whatever its code.
- **Size.** Each player is sent what is near them, and only what changed: a few hundred bytes
  per update for a few players shooting, deflated when long.

## Limits

- 8 players, one per machine.
- Nothing relays a game: both ends must be reachable directly (see above).
- The host is the server: when it stops, the game stops for everyone. For a game that must
  outlive its players, `lucarne host`.
- The meeting point is one, online, for every game; only the first messages go through it.
- **Cheating is easy**: a player's machine says where its own actors are and what they hit,
  and nothing checks it. Play with people you trust. Keep on the server what must not be
  lied about for the game to make sense (the score, who won).
- What lives elsewhere is shown a moment late, and a question takes the line's way there and
  back. Two players' actors that push each other see each other a moment in the past.
- Services live on the server, with their menus: a menu a guest opens answers after the line.
