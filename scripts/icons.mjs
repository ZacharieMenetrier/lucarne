// Makes every picture of the Lucarne logo: in editor/public the web app's icons, the favicon
// and their PNG and ICO copies; app/icon.png, the desktop app's. The logo is drawn here once; the files are its outputs.
//
//   npm run icons
//
// The logo: three windows cut into a cream surface, opening onto the night (a few pixel
// stars), and a flame standing out above the surface where the fourth window would be.
// The PNGs are drawn by headless Chrome from the SVGs (CHROME names its binary, if it is
// not the macOS default), so what the browser draws is what every size shows.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'editor', 'public')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

// --- The mark, in a 100 × 100 box --------------------------------------------------------

const RED = '#E8505E'
const CORE = [73, 36.5]
const WINDOWS = [[8, 8], [8, 54], [54, 54]]
const FLAME = 'M77 4C73 12 88 19 88 32a15 15 0 0 1-30 0C58 20 70 15 77 4Z'
// The flame drawn wider than it was first drawn, to fill its cell: it must read at 16 px.
const WIDE = 'translate(73 47) scale(1.27 1) translate(-73 -47)'

const pane = (x, y, attrs = '') => `<rect x="${x}" y="${y}" width="38" height="38" rx="10" ${attrs}/>`
const flamePath = (attrs = '') => `<path transform="${WIDE}" d="${FLAME}" ${attrs}/>`

// The same stars in every window, turned a quarter more in each, so that none repeats.
const STARS = [[6, 7, 1.4], [27, 5, 1], [17, 15, 1], [31, 21, 1.4], [9, 27, 1], [24, 31, 1], [14, 34, 1.4]]
const turn = ([x, y, s], k) => [[x, y], [38 - y - s, x], [38 - x - s, 38 - y - s]][k].concat(s)

// The flame: red, with a small yellow core in a wide, soft glow that stays inside it.
const flame = () =>
  `<defs><filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="5.5"/></filter>` +
  `<clipPath id="flame">${flamePath()}</clipPath></defs>` +
  flamePath(`fill="${RED}"`) +
  `<g clip-path="url(#flame)"><circle cx="${CORE[0]}" cy="${CORE[1]}" r="13" fill="#FFE45C" filter="url(#glow)"/></g>` +
  `<circle cx="${CORE[0]}" cy="${CORE[1]}" r="5.5" fill="#FFD23F"/>`

// The whole mark. `small` leaves out what disappears below 64 px (the stars, the lit lip
// under each window): at favicon sizes it only blurs the windows' edges.
const mark = ({ small = false } = {}) =>
  `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0B1530"/><stop offset="1" stop-color="#22396B"/></linearGradient>` +
  WINDOWS.map(([x, y], i) => `<clipPath id="w${i}">${pane(x, y)}</clipPath>`).join('') +
  `<filter id="wall" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter>` +
  `<filter id="lift" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="3.5" stdDeviation="3" flood-color="#5A3A1C" flood-opacity=".4"/></filter></defs>` +
  // A window: the lit lip of the surface below its edge, the sky, its stars, then the
  // shade its walls throw inside it.
  (small ? '' : `<g fill="#FFFFFF" opacity=".9">${WINDOWS.map(([x, y]) => pane(x, y + 1.2)).join('')}</g>`) +
  WINDOWS.map(([x, y], i) =>
    pane(x, y, 'fill="url(#sky)"') +
    `<g clip-path="url(#w${i})">` +
    (small ? '' : STARS.map((star) => turn(star, i)).map(([sx, sy, s], j) =>
      `<rect x="${x + sx}" y="${y + sy}" width="${s}" height="${s}" fill="${j % 3 ? '#FFFFFF' : '#FFE9A8'}" opacity="${j % 2 ? 0.75 : 1}"/>`).join('')) +
    `<rect x="${x - 6}" y="${y - 6}" width="50" height="50" rx="14" fill="none" stroke="#000" stroke-opacity=".95" stroke-width="14" transform="translate(2 3)" filter="url(#wall)"/>` +
    `</g>`).join('') +
  // The flame stands out of the surface: its shadow, then the flame.
  `<g filter="url(#lift)">${flamePath(`fill="${RED}"`)}</g>` + flame()

const CREAM = `<linearGradient id="cream" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F8F4EB"/><stop offset="1" stop-color="#EEE7D8"/></linearGradient>`

// --- The pictures --------------------------------------------------------------------------

// The app icon is one full square, for every system and purpose: each rounds it itself
// (macOS and iOS into their squircle, Android into its mask). A rounded tile drawn with a
// margin around it, as a native macOS icon is, gets shrunk once more and looks small.
//
// The mark has the design's share of the rounded tile: 7.2 on an 824 px tile, so 8.95 on
// the 1024 px square (1024 × 7.2 / 824). There is no separate maskable icon drawn smaller
// for Android's safe zone: Safari picks the maskable icon for a web app's Dock icon, and a
// small one showed the mark at 59% of the tile. At this size the windows' far corners stay
// inside a circle as wide as the square, but not inside the maskable safe zone (a circle of
// 80% of the width): an Android launcher that crops tighter than a full circle trims them.
const app = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><title>Lucarne</title><defs>${CREAM}</defs>` +
  `<rect width="1024" height="1024" fill="url(#cream)"/>` +
  `<g transform="translate(64.5 64.5) scale(8.95)">${mark()}</g></svg>\n`

// The desktop app's icon (app/icon.png, made into each system's format by electron-builder)
// is shown as it is: macOS rounds a web app's icon, never a native app's. So it is the
// rounded tile with its margin, as a native macOS icon is drawn: an 824 px tile on the 1024 px
// square (Apple's grid), with the mark at the design's 7.2, and a soft shadow under the tile.
const desktop = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><title>Lucarne</title><defs>${CREAM}` +
  `<filter id="tile" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity=".3"/></filter></defs>` +
  `<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#cream)" filter="url(#tile)"/>` +
  `<g transform="translate(152 152) scale(7.2)">${mark()}</g></svg>\n`

// The favicon is shown as it is, never masked, on light and dark tabs: it carries its own
// cream tile, rounded, filling the whole box so the mark is as big as it can be.
const favicon = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><title>Lucarne</title><defs>${CREAM}</defs>` +
  `<rect width="100" height="100" rx="22" fill="url(#cream)"/>` +
  `<g transform="translate(4 3) scale(.92)">${mark({ small: true })}</g></svg>\n`

// --- Rasters -------------------------------------------------------------------------------

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-icons-'))

// Draws an SVG at size × size, at 1x, with transparency kept.
function png(svg, size) {
  const svgFile = path.join(tmp, `${size}-${Math.random().toString(36).slice(2)}.svg`)
  const page = `${svgFile}.html`
  const out = `${svgFile}.png`
  fs.writeFileSync(svgFile, svg)
  fs.writeFileSync(page, `<!doctype html><style>html,body{margin:0;background:transparent}</style><img src="${path.basename(svgFile)}" width="${size}" height="${size}" style="display:block">`)
  execFileSync(CHROME, ['--headless=new', '--force-device-scale-factor=1', '--hide-scrollbars', '--default-background-color=00000000',
    '--virtual-time-budget=3000', `--window-size=${size},${size}`, `--screenshot=${out}`, `file://${page}`], { stdio: 'ignore' })
  return fs.readFileSync(out)
}

// An ICO holding PNGs, one per size (every browser that reads .ico reads PNG inside it).
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(([size, data], i) => {
    const e = 6 + 16 * i
    head.writeUInt8(size >= 256 ? 0 : size, e)
    head.writeUInt8(size >= 256 ? 0 : size, e + 1)
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...images.map(([, data]) => data)])
}

const write = (name, data, dir = PUBLIC) => {
  fs.writeFileSync(path.join(dir, name), data)
  console.log(`wrote ${path.relative(path.join(PUBLIC, '..', '..'), path.join(dir, name))}`)
}

write('icon.svg', app())
write('favicon.svg', favicon())
write('icon-192.png', png(app(), 192))
write('icon-512.png', png(app(), 512))
write('apple-touch-icon.png', png(app(), 180))
write('icon.png', png(desktop(), 1024), path.join(PUBLIC, '..', '..', 'app'))
write('favicon.ico', ico([16, 32, 48].map((size) => [size, png(favicon(), size)])))
fs.rmSync(tmp, { recursive: true, force: true })
