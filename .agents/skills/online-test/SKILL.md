---
name: online-test
description: Test Lucarne multiplayer between two browsers after changing the runtime network, meeting point, or player connection and rendering behavior.
---

# Testing online play

From the engine checkout, install the browser once with `npx playwright install chromium`.
Run `npm run smoke:browser`. The script copies the example game into a temporary directory,
starts the checkout's server with a local meeting point, checks seeded play, and verifies that
a guest connects to the host. It uses two browser processes and an isolated port.

To inspect it by hand, run `npm run preview:test-editor -- --local-meet` and open
`http://localhost:5174/?play&seed=42` in two independent browser profiles. The example game
needs a host and join action for a manual test. See the [multiplayer guide](../../../docs/players.md)
and the fixture service in [scripts/smoke-browser.mjs](../../../scripts/smoke-browser.mjs).
Keep the host page active. Use `lucarne.online()` and `lucarne.players()` to check each side.

Changes in the hosted worker need a separate check in the worker environment. Deployment is
the user's call.
