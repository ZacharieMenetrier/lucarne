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
  Revisit if guests ever simulate (prediction needs the whole world).

- **Guests wait for nothing they need not** (2026-12-14). A key or a touch leaves the moment
  it changes (gamepads, only read, at each frame). The guest's clock waits for 97% of recent
  pictures, not the slowest (a Wi-Fi stall would keep every picture 50 to 100 ms late for
  seconds), and on a display whose frames fall evenly on updates (60, 120 Hz) shows each
  picture whole, as the host does, instead of between two (half an update sooner on average).
  Each picture says which of the guest's messages of buttons it was made with: the play bar
  shows the delay a guest feels, measured.
  **Rejected:** prediction on guests (a guest runs no code: it cannot know what a button does);
  a low-latency canvas (`desynchronized`: ignored on macOS and by Safari, tearing on Windows).

**Why:** elegance and low friction over the best possible feel; Lucarne is not for fighting
games. A guaranteed zero bill matters more than reaching every network.

**Rejected:** lockstep (needs determinism, desyncs, joining only at a restart); rollback
(generator scripts cannot be copied); per-gigabyte relays such as Cloudflare TURN. If a relay
ever returns, it must have a hard bandwidth cap (a self-hosted coturn under a fixed-price
server's traffic).
