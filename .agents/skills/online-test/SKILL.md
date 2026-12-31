---
name: online-test
description: Test Lucarne multiplayer between two browsers after changing the runtime network, meeting point, or player connection and rendering behavior.
---

# Testing online play

From the engine checkout, install the browser once with `npx playwright install chromium`.
Run `npm run smoke:browser`. The script copies the example game into a temporary directory,
starts the checkout's server with a local meeting point, checks seeded play, and verifies that
a guest connects to the host and guesses its own hero ahead, then that a guest joins a server
with nobody at it (`lucarne host`, which needs Chrome, Edge or Chromium installed on the
computer). It uses two browser processes and an isolated port.

`npm test` covers the rest without a browser: `tests/online.test.ts` plays a server and its
guests in one process over a network it makes late, uneven and lossy (`tests/online.ts`).
Add a case there for anything about prediction, snapshots or lag; `tests/bench/online.scale.ts`
(`npm run bench`) says what a crowded room costs.

To inspect it by hand, run `npm run preview:test-editor -- --local-meet` and open
`http://localhost:5174/?play&seed=42` in two independent browser profiles. The example game
needs a host and join action for a manual test. See the [multiplayer guide](../../../docs/players.md)
and the fixture service in [scripts/smoke-browser.mjs](../../../scripts/smoke-browser.mjs).
Keep the host page active. Use `lucarne.online()` and `lucarne.players()` to check each side.

Changes in the hosted worker need a separate check in the worker environment. Deployment is
the user's call.
