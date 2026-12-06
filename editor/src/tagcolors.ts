// One color per tag (see runtime/tags.ts), the same everywhere a tag shows: the Box tool's
// hatching on the board, the card's Boxes, the World page, the matrix and the play overlay. The first
// tag keeps the red walls always had; the others go around the color wheel by the golden
// angle, so neighbouring slots never look alike.

/** A tag's color, "#rrggbb". */
export function tagColor(slot: number): string {
  if (slot === 0) return '#e0566b'
  const hue = (352 + slot * 137.508) % 360
  return hslToHex(hue, 0.62, 0.58)
}

/** A tag's color with an alpha, for fills: "rgba(…)". */
export function tagFill(slot: number, alpha: number): string {
  const c = tagColor(slot)
  const n = parseInt(c.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return `#${[f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`
}
