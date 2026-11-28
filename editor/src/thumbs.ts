// Small pictures of images, for lists: the sprite list, the frames of an animation.

import type { Bitmap } from './bitmap'
import { h } from './dialog'
import { toImageData } from './png'

/** Image thumbnail (the canvas is scaled up in CSS, without smoothing). */
export function makeThumb(bmp: Bitmap, size = 32): HTMLCanvasElement {
  const c = h('canvas', { className: 'thumb', width: bmp.width, height: bmp.height })
  c.getContext('2d')!.putImageData(toImageData(bmp), 0, 0)
  const scale = size / Math.max(bmp.width, bmp.height)
  c.style.width = `${Math.max(1, Math.round(bmp.width * scale))}px`
  c.style.height = `${Math.max(1, Math.round(bmp.height * scale))}px`
  return c
}
