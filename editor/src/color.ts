// A color is a 32-bit integer laid out like ImageData pixels read through a
// Uint32Array (little-endian): 0xAABBGGRR. 0 = transparent.

import { SHADE_ALPHA } from '../../runtime/shade'

export type Color = number

export const TRANSPARENT: Color = 0

/**
 * The shade ink: shadows (see runtime/shade.ts). Saved as black at half opacity, so other
 * tools show a shadow too; black, so the PNG keeps it exactly (a canvas stores colors
 * multiplied by their opacity).
 */
export const SHADE: Color = (SHADE_ALPHA << 24) >>> 0

/** Is a pixel shade? Any pixel neither opaque nor empty is, as the game reads it. */
export function isShade(c: Color): boolean {
  const a = c >>> 24
  return a !== 0 && a !== 255
}

const HEX_RE = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i

export function isHex(text: string): boolean {
  return HEX_RE.test(text.trim())
}

export function hexToColor(hex: string): Color {
  const m = HEX_RE.exec(hex.trim())
  if (!m) throw new Error(`Invalid color: ${hex}`)
  const rgb = parseInt(m[1], 16)
  const r = (rgb >> 16) & 255
  const g = (rgb >> 8) & 255
  const b = rgb & 255
  const a = m[2] ? parseInt(m[2], 16) : 255
  return normalize(((a << 24) | (b << 16) | (g << 8) | r) >>> 0)
}

/** Every fully transparent pixel is 0. */
export function normalize(c: Color): Color {
  return c >>> 24 === 0 ? 0 : c >>> 0
}

function hex2(n: number) {
  return n.toString(16).padStart(2, '0')
}

export function colorToHex(c: Color): string {
  const r = c & 255
  const g = (c >>> 8) & 255
  const b = (c >>> 16) & 255
  const a = c >>> 24
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 255 ? hex2(a) : ''}`
}

/** A #rrggbb color with an alpha, for fills: "rgba(…)". */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1, 7), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export function colorToCss(c: Color): string {
  return `rgba(${c & 255}, ${(c >>> 8) & 255}, ${(c >>> 16) & 255}, ${(c >>> 24) / 255})`
}
