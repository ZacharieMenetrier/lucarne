# Music

- **Recorded instruments, no synthesis.** A song is notes, played live with one recording per
  instrument, a single note. The user compared both on a test page and preferred real
  recordings by far. Don't reopen synthesis or SNES BRR.
- **16 kHz, 16-bit**, 4-point Gaussian interpolation (2026-11-27; 8-bit first, then judged to
  have too many artifacts). `quantize()` in `runtime/sound/sound.ts` is the one rounding.
- **What the engine does to a note, and nothing else**: it plays the recording from its start,
  pitched by speed; fades out in 0.1 s when it ends; past the recording's end, its last 5 waves
  repeat (where the wave matches, crossfaded). A 1 s loop gave an audible rhythm; 5 waves sound
  like a steady tone. The whole recording plays (cutting it to an attack plus waves was
  rejected). No vibrato, no effects, no per-instrument settings but a volume.
- **Built-in instruments** come from the University of Iowa's samples (free for any use) and
  VSCO 2 CE, prepared by `scripts/instruments.mjs` from sources kept outside the repo
  (`~/Documents/lucarne-instrument-sources`). A game's instrument of the same name replaces one.
- **The Music page**: one grid with every instrument (the selected one in front), a fixed
  sixteenth-note grid, no off-grid notes; a song ends with the bar of its last note; tempo and
  time (4/4, 3/4, 6/8: many old French songs are in 6/8). No key, no scale lock, no guides
  ([ui.md](ui.md): simple means minimal).
- **Singing a track**: the take replaces the part sung over, pitch to the nearest semitone
  after the take's overall detuning, time on the sixteenth grid; on a drum, attacks are hits.

**Open:** effects (reverb, echo) for music; how well singing works with the user's real voice.
