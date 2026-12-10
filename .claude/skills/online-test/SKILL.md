---
name: online-test
description: Test Lucarne's online play between two real pages (a host and a guest over WebRTC), for a change to runtime/net/, server/meet.mjs or server/worker.mjs, or to check that two players can join and play.
---

# Testing online play between two pages

The Browser pane cannot do it: its WebRTC never connects. Drive two headless Chrome processes
instead, one page each, through the DevTools protocol (a hidden page gets no frames, so each
needs its own process).

1. Start the test editor on a throwaway game (`npm run dev -- "$TMPDIR/lucarne-test-game"
   --port 5174`, in the background), never on the user's game or port 5173. To try a change to
   `server/meet.mjs` or `server/worker.mjs` before it is deployed, add `--local-meet`: the pages
   then meet on the Mac.
2. Launch two Chromes, each with its own `--user-data-dir` and `--remote-debugging-port`, and:
   `--headless=new --allow-loopback-in-peer-connection
   --disable-features=WebRtcHideLocalIpsWithMdns` (without the last one macOS asks for local
   network access).
3. In each, open `http://localhost:5174/?play` and drive the game with `window.lucarne`
   (`docs/testing.md`): the host's game calls `net.host()` and gives its code, the guest's
   `net.join(code)`; `lucarne.online()` says each side's role, guests, bytes and delay, and
   `lucarne.players()` who is there.
4. Without `--local-meet`, the pages meet through the real meeting point
   (`https://lucarne-meet.lucarne.workers.dev`), shared with every player: open a few rooms,
   never many, and close the Chromes when done.

Deploying a change to the meeting point (`npx wrangler deploy`) is the user's call.
