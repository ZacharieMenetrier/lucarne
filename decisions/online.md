# Online

Decided 2026-12-05, built the same day; the meeting point deployed 2026-12-09. Rebuilt
2026-12-31 as a server whose players guess ahead, and 2027-01-02 as actors that each live on
one machine.

- **Every actor lives on one machine** (2027-01-02, replacing "the server decides, each
  player's machine guesses ahead" of 2026-12-31, itself replacing "the host streams" of
  2026-12-05). The server runs the game: its services and every actor that is nobody's. A
  player's own actors (`spawn(Hero, { x, y, player })`, and what they spawn) live on that
  player's machine, with their ordinary scripts and the buttons just pressed. Each machine
  tells the server the state of what lives on it; the server sends each player the state of
  what they see (only what changed since what they confirmed); every machine keeps copies
  and runs `draw()` and `ui()` on them. A machine reads everything and changes only what
  lives on it; the rest it asks: `ask(thing).method(...)` runs the game's own method where
  the thing lives, and a script may wait for the answer. Anyone joins at any time, a player
  never waits to see what they do, and a game for one player plays online as it is.
  - *A hero is an ordinary actor.* `control()`, the one method that ran every update so that
    a guess could be replayed, is gone with the guess: there is no second loop beside scripts.
  - *`player` is given at `spawn`, for good*: where an actor lives never changes, so nothing
    is handed from one machine to another.
  - *Changing a copy throws* for what the engine can see (`move`, `place`, `remove`,
    `start`, `x`, `y`, `box`, `layer`), naming where the actor lives. A plain field written on
    a copy cannot be seen, and is undone by the next state from its machine.
  - *`ask` is the same line everywhere*: called at once when the thing lives here. Questions
    are numbered, sent again until confirmed, and run once, in order; a thing that is gone
    answers `undefined`.
  - *Cheating is easy, and that is accepted*: a player's machine says where its actors are
    and what they hit. Online is for friends. The server still never takes from a guest the
    state of what lives elsewhere.
  - *Services live on the server*, menus included, for now: they read each player's buttons
    there, a moment late.
  - **Rejected:** the guess of 2026-12-31 (`control()` was a second way to write a hero, what
    it read had to be fields, and a hero that the server disagreed with was put back);
    scripts guessed ahead by rewinding them (built and dropped 2027-01-01: generators cannot
    be copied, so every script had to be rewritten by the build); actors handed over to the
    player nearest them (where an actor lives would change under its scripts); checking what
    a guest says of its own actors (a second judge of every rule of every game).
  - *Everyone joins through `joined()`*, the machine's own player first, so one loop welcomes
    players whether the game is hosted from a window or by `lucarne host`.
  - *Guests are sent what is near their camera*, their own actors and what fields name; a
    `#private` field never leaves the server. So a guest cannot show, or be made to reveal,
    what it was not sent.
  - *`lucarne host` is the game's page in a browser without a window* (the computer's own
    Chrome, Edge or Chromium). **Rejected:** a server in Node: it needs the game's data loaded
    without a DOM and a WebRTC library, a second way to run a game to keep in step with the
    first, for what a headless page already does.
  - **Rejected:** the pictures streamed, as before (a guest could not act before the host
    answered: fine for a slow game, not for a fast one, and everything a player did waited a
    round trip); lockstep (needs determinism, desyncs, joining only at a restart); rollback of
    the whole game on every machine (generator scripts cannot be copied, and every machine
    would know everything); an option per actor or per game for any of it.
- **One player per machine, at most 8.** No couch coop, no split screen. `players`, `joined()`,
  `left()`, `player.number` (the smallest free, 1 the machine running the game), `player.id`
  (random per machine, kept), `player.input`, `player.camera`, `player.music`,
  `player.play(sound)`; `input` and `camera` are player 1's. `screen.viewer` is readable only
  in `draw()` and `ui()`. `game.restart()` keeps the players, who join again.
- **The connection is the game's UI**, on building blocks: `net.host()` gives a 5-letter code,
  `net.join(code)`, `net.close()`, `net.leave(player)`, `net.ended`. No engine invite screen.
- **Saves are the running machine's.** Nothing is sent on join; a guest's things are kept in
  the host's saves under their `player.id`.
- **One meeting point, online**, at a fixed address in the engine (`MEETING_POINT`,
  `runtime/net/webrtc.ts`): the editor, with or without the server, and every web build meet there.
  Never a game's setting. `lucarne dev --local-meet` serves one locally, for engine work only.
  It is a Cloudflare Worker on the user's account; deploying it is the user's call.
- **STUN only, never billed** (2026-12-09): the Workers Free plan, no TURN relay. Abuse may
  lock the feature until the next day; it can never cost money. Two players whose networks
  refuse a direct connection cannot play together, and the join says so.

- **Maps travel as what differs from the files** (2026-12-11). A guest has the maps of its
  own files. Each snapshot says which maps are in the world (the copies and where, the maps of
  the files removed), as one text sent when it changes, and holds the changed cells near the
  guest's camera, keyed by map and cell. A cell no longer sent is as its file has it. A game
  that changes no tile sends nothing for its maps.

- **Guests wait for nothing they need not** (2026-12-14, kept). The guest's clock for the
  others waits for 97% of recent snapshots, not the slowest. Each message of buttons carries
  the five before it: one lost is in the next, with no resend to wait for. Long messages are
  deflated (a quarter of the size for a crowded room).
  **Rejected:** a low-latency canvas (`desynchronized`: ignored on macOS and by Safari,
  tearing on Windows).

- **A missing snapshot is bridged, never waited for** (2026-12-31). When the snapshot due is
  not there, the guest shows the next one part of the way, or carries what moves on for one
  update when there is none yet: a lost packet shows as nothing rather than as a stop and a
  leap. **Rejected:** a larger margin so that it is rarely missing (everyone later, always);
  guessing further than one update (a turn then shows as a jump back).

- **The server keeps as few buttons in hand as the line allows** (2026-12-31). One message per
  player, up to four while theirs arrive in bursts (each update it had none counts, and is
  forgotten over a few seconds). A guest is told how many wait beyond that, and skips a frame
  of buttons when some always do (its clock runs faster than the server's).
  **Rejected:** a fixed, larger buffer (every player later for the sake of the worst line); a
  setting; dropping the buttons that pile up (presses lost).

- **A guest's messages are held to what a guest may say** (2026-12-31, widened 2027-01-02):
  which buttons it holds, numbered, which snapshot it has, the state of the actors that live
  on its machine, and its questions and answers. Anything too long, too frequent, not a
  message, or confirming a snapshot never sent is passed over; the state of an actor that
  lives elsewhere is never taken from a guest, and a question runs only a method of the
  game's own.

- **Silence is counted by the server** (2026-12-31, after a review): in its own updates with
  no new buttons (not on a clock: a server that stood still silences nobody; not by any
  message: the same one again says nothing). Buttons that arrive in a rush after a silence
  are let go rather than played late. A guest is sent a made-up name for each other player,
  never their id. **Rejected:** trusting any of these from the guest because honest clients
  send them right.

- **A player who leaves takes their actors with them** (2027-01-02, replacing "what a player
  leaves behind plays on"): what lived on their machine has nowhere to run. The game removes
  what it kept of them in `left()`.

- **`lucarne host` restarts the game by itself** (2026-12-31) when it stops, the browser exits
  or the page reports nothing for 30 seconds, waiting longer each time in a row (to a minute).
  A server nobody watches must come back. **Rejected:** a flag to turn it off.

- **A server has one code for good, and is listed** (2026-12-31). The code is the first 12
  letters of the SHA-256 of a key kept on the server's computer: the meeting point gives that
  room to whoever has the key and stores nothing, so the code survives the server's restarts
  and the meeting point's, and nobody can take it while the server is down. A game joins it
  by itself (`net.join('…')`), or asks for the servers of its version (`net.servers()`) and
  lists or joins them. Only servers are listed: a room a player opened is found by its code
  alone, as friends expect. **Rejected:** a 5-letter code asked for again (anyone could open
  it first while the server was down, and the players' games would join theirs); reserved
  codes kept by the meeting point (storage, and rooms held for servers that never return); a
  flag on `lucarne host` to choose between a short and a fixed code (a server is always the
  one players come back to); a server's name or description in the list (a game that wants
  them puts them in its own fields, seen once joined); listing players' rooms (a game with a
  public lobby runs a server).

**Why:** a fast game must answer the player's buttons at once and still be fair, with no
networking code in the game. A guaranteed zero bill matters more than reaching every network.

**Rejected:** per-gigabyte relays such as Cloudflare TURN. If a relay
ever returns, it must have a hard bandwidth cap (a self-hosted coturn under a fixed-price
server's traffic).
