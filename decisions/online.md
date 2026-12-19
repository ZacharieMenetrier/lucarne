# Online

Decided 2026-12-05, built the same day; the meeting point deployed 2026-12-09.

- **The host streams.** The host runs the only copy of the game; guests send their buttons and
  receive their picture (the `screen` calls of each update, only what changed), the sounds with
  where they play, and the music. Guests draw with their own copy of the assets, and joining
  checks both copies match. Anyone joins at any time, a bad connection only hurts its owner,
  and the session ends when the host leaves.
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

- **Maps travel as what differs from the files** (2026-12-11). A guest draws the maps from its
  own files. Each picture says which maps are in the world (the copies and where, the maps of
  the files removed), as one text sent when it changes, and holds the changed cells its camera
  sees (and one cell around, for autotiles), keyed by map and cell, diffed against the picture
  the guest acknowledged like actors. A cell no longer sent is as its file has it. A game that
  changes no tile sends nothing for its maps.
  **Rejected:** the world's operations replayed on guests over the reliable channel (two worlds
  kept in step drift once one operation is missed, and pictures would wait on it); the maps'
  draw calls in every picture (about 15 KB a picture, every scroll resending everything); every
  visible cell, changed or not (cheap with diffs, but a screenful each time a map is entered).
  (A guest who steers runs one method, among the walls only: it needs no more of the world.)

- **Guests wait for nothing they need not** (2026-12-14). A key or a touch leaves the moment
  it changes (gamepads, only read, at each frame). The guest's clock waits for 97% of recent
  pictures, not the slowest (a Wi-Fi stall would keep every picture 50 to 100 ms late for
  seconds), and on a display whose frames fall evenly on updates (60, 120 Hz) shows each
  picture whole, as the host does, instead of between two (half an update sooner on average).
  Each picture says which of the guest's messages of buttons it was made with: the play bar
  shows the delay a guest feels, measured.
  **Rejected:** a low-latency canvas (`desynchronized`: ignored on macOS and by Safari, tearing on Windows).

- **A guest's own actor moves at once** (prototype, 2026-12-19): `actor.steer(player, this.walk)`.
  One method, what the actor does by itself, runs on the host and ahead of it on the guest's machine, which
  replays it from the host's last answer (`runtime/net/predict.ts`). This takes back "no
  prediction: a guest runs no code", for that method only.
  **Why:** everything else in the delay was trimmed already, and a fast game still felt slow: at
  an 80 ms ping, a press was seen after 128 ms; steered, after 10 (two Chromium pages, a
  slowed WebRTC channel). A whole game cannot run ahead (generator scripts cannot be copied); a
  plain method and plain fields can.
  **The host never trusts a guest:** it hears buttons, never places, and takes one step per
  update. A step late is taken to hold what the one before did, never waited for: holding the
  connection back must not stop the game or bank steps.
  **It draws and sounds at once too:** a late swing is what a fast game shows most. The host sends
  the actor's fields, animations included, and the guest runs its `draw()`; a sound `walk` plays is
  heard there, and not again when the host sends it. A `draw()` that needs the host's world is not
  refused (it is fine on the host): the guest falls back to the host's drawing, never a wrong one.
  What it hit is never guessed: a coin or a kill taken back is worse than one late.
  **The same rules alone as online:** what the method may not read throws in a game for one player
  too, or a game would break only once it is played online.
  **Rejected:** the guest saying where it is (a cheater would say anything); running the actor's
  scripts ahead (they reach the whole world); finding by itself which script moves the hero (it
  cannot be told from the others); `steer` as a method name the engine calls, as `create()` is (an
  actor needs to say who steers it, and a boat or a hero may take turns).
  **Open:** actors it makes (an arrow) are late; judging hits by what the
  guest saw (the host would have to measure and cap the delay, never believe the guest's); a
  real connection, and how it feels to play.

**Why:** elegance and low friction over the best possible feel; Lucarne is not for fighting
games. A guaranteed zero bill matters more than reaching every network.

**Rejected:** lockstep (needs determinism, desyncs, joining only at a restart); rollback
(generator scripts cannot be copied); per-gigabyte relays such as Cloudflare TURN. If a relay
ever returns, it must have a hard bandwidth cap (a self-hosted coturn under a fixed-price
server's traffic).
