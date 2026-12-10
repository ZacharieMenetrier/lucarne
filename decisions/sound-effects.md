# Sound effects

The Sounds page comes from the user's own Pixel SFX tool (2026-11-23).

- **Drawn and synthesized**, unlike music: a 24 × 24 grid (time, pentatonic pitch), a volume
  per column, one texture per sound, and grit, glide, speed, echo, ring. `sounds/<name>.json`
  keeps the drawing and settings, readable; the sound is made from it.
- **Mono, 16 kHz, 16-bit**, like the instruments.
- **Playing**: `sound('jump').play()`, no settings: where it plays is all a play says. A sound
  played again while it rings starts over (no overlap). Four takes are made per sound, the
  first at load, the rest in a Worker, and a play picks one that was not the last.
- **Rendering is plain synchronous JavaScript**, matching Web Audio's graph (its 128-frame
  feedback lag included). Echo left OfflineAudioContext after about 1 in 5 Metal clicks stayed
  silent in Safari.
- **Textures**: switching textures must stay snappy, so no texture may render slower than Metal,
  the slowest (`npm run bench` checks it). New textures stay under 7 kHz: the 44.1 → 16 kHz
  resampling folds higher content back as spurs. Keep the tool's choices: drawing is the core,
  one texture per sound, a triangle Retro, a natural Noise; don't "improve" textures. Tonal pops
  read as water, not fire (Fire is noise snaps over a low roar).
- **Looping**: no loop flag in the file. The editor's Loop is a view toggle; a loop folds the
  tail (ring and echo) back over the start, so it repeats with no seam.

**Open:** the API for a game to loop a sound; the 16 kHz textures not all judged by ear yet.
