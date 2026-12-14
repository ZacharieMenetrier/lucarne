// The engine's pipeline: where everything a frame holds goes, run for every displayed frame on
// every machine. It draws the art as saved, straight onto the screen: the ground, then each
// layer from the bottom (its tiles, then its things from the top of the world down), then the
// UI over everything.
//
// Every thing is drawn through its own shader: a sprite's pixels, a fill's color, a text's
// glyphs in its color (lucarne/shaders/ in a game folder). This file only says where things go
// and in what order. A game that copies it to render.ts, at the top of its folder, draws with
// its copy instead, and owns it (lucarne/docs/rendering.md).

import type { Frame } from 'lucarne'

export function render(frame: Frame) {
  const screen = frame.screen
  screen.draw(frame.ground)
  for (const layer of frame.layers) {
    screen.draw(layer.tiles)
    // The lower one in front; at the same y, the one made first behind.
    screen.draw(layer.things.sort((a, b) => a.y - b.y || a.order - b.order))
  }
  screen.draw(frame.ui)
}
