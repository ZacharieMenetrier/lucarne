// Draws site/og.png: the picture a link to the landing page shows when it is shared (its
// og:image), 1200 × 630.
//
//   npm run og
//
// The page's night and title, and a little town drawn from the page's tiles (site/art/). Drawn
// by headless Chrome (CHROME names its binary, if it is not the macOS default), as scripts/icons.mjs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const site = path.join(root, 'site')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const url = (file) => 'file://' + file

// The logo's flame, as the page draws it after its title.
const FLAME = 'M77 4C73 12 88 19 88 32a15 15 0 0 1-30 0C58 20 70 15 77 4Z'
const stretch = 'translate(73 47) scale(1.27 1) translate(-73 -47)'
const flame = `<svg viewBox="52 2 42 47"><defs>
  <filter id="core" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="5.5"/></filter>
  <clipPath id="shape"><path transform="${stretch}" d="${FLAME}"/></clipPath></defs>
  <path transform="${stretch}" d="${FLAME}" fill="#E8505E"/>
  <g clip-path="url(#shape)"><circle cx="73" cy="36.5" r="13" fill="#FFE45C" filter="url(#core)"/></g>
  <circle cx="73" cy="36.5" r="5.5" fill="#FFD23F"/></svg>`

const html = `<!doctype html>
<meta charset="utf-8">
<style>
  @font-face { font-family: 'BoldPixels'; src: url('${url(path.join(site, 'fonts/BoldPixels.ttf'))}'); }
  @font-face { font-family: 'Hanken Grotesk'; font-weight: 100 900;
    src: url('${url(path.join(root, 'editor/src/fonts/HankenGrotesk-Variable.woff2'))}'); }
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body { position: relative; color: #fff; font-family: 'Hanken Grotesk', sans-serif;
    background: linear-gradient(180deg, #0b1530, #22396b); -webkit-font-smoothing: antialiased; }
  canvas { position: absolute; image-rendering: pixelated; }
  #sky { inset: 0; }
  .text { position: absolute; left: 72px; top: 0; bottom: 0; width: 500px;
    display: flex; flex-direction: column; justify-content: center; }
  .brand { display: flex; align-items: center; gap: 14px; font-weight: 750; font-size: 30px; }
  .brand img { width: 52px; height: 52px; border-radius: 13px; }
  /* As on the page: whole font pixels (a multiple of 16), a hard shadow one font pixel down,
     and the logo's flame after the title, with its glow. */
  h1 { font-family: 'BoldPixels'; font-weight: 400; font-size: 64px; line-height: 1.08;
    margin: 34px 0 28px; -webkit-font-smoothing: none; text-shadow: 0 .0625em 0 rgba(4, 9, 24, .6); }
  h1 em { font-style: normal; color: #e8505e; white-space: nowrap; }
  h1 svg { width: .38em; height: .44em; margin-left: .1em; vertical-align: baseline; overflow: visible;
    filter: drop-shadow(0 0 4px rgba(255, 170, 70, .55)); }
  p { margin: 0; font-size: 24px; white-space: nowrap; line-height: 1.35; color: rgba(255, 255, 255, .72); }
  #town { right: 64px; top: 155px; width: 544px; height: 320px; border-radius: 10px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, .45); }
</style>
<canvas id="sky" width="1200" height="630"></canvas>
<div class="text">
  <div class="brand"><img src="${url(path.join(root, 'editor/public/icon-192.png'))}">Lucarne</div>
  <h1>A pixel art game engine with <em>big opinions${flame}</em></h1>
  <p>Draw, compose, code and play, in one place.</p>
</div>
<canvas id="town" width="272" height="160"></canvas>
<script>
  // Stars: many at the top of the night, none by the middle, as on the page.
  const sky = document.getElementById('sky').getContext('2d')
  let s = 7
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32
  for (let i = 0; i < 140; i++) {
    const x = rnd() * 1200, y = rnd() ** 2 * 380
    sky.fillStyle = 'rgba(255, 255, 255, ' + (0.25 + rnd() * 0.6) * (1 - y / 400) + ')'
    sky.beginPath(); sky.arc(x, y, 0.6 + rnd() * 1.1, 0, Math.PI * 2); sky.fill()
  }
  const COLS = 17, ROWS = 10, VILLAGER = 99, HERO = 85
  // The town: a forest along the top, two houses and the well, stone paths from the doors to
  // the square, a fence along the bottom with a way out, and two people who live there.
  function buildTown() {
    const ground = [], things = []
    for (let r = 0; r < ROWS; r++) {
      ground.push([])
      for (let c = 0; c < COLS; c++) {
        const v = (c * 7 + r * 13 + c * r) % 23
        ground[r].push(v === 0 || v === 11 ? 2 : v < 5 ? 1 : 0)
      }
    }
    // The square, its grass edges drawn by the tiles themselves.
    for (let r = 5; r <= 8; r++) for (let c = 5; c <= 11; c++) {
      ground[r][c] = (r === 5 ? 12 : r === 8 ? 36 : 24) + (c === 5 ? 0 : c === 11 ? 2 : 1)
    }
    for (const [c, r] of [[2, 5], [2, 6], [3, 6], [4, 6], [14, 5], [14, 6], [13, 6], [12, 6], [8, 9]]) ground[r][c] = 43
    const put = (n, c, r) => things.push({ n, c, r })
    // The forest: tall pines and autumn trees, a bush now and then.
    'POPBPOPPOBPOPPOBP'.split('').forEach((k, c) => {
      if (k === 'B') { put(28, c, 0); put(5, c, 1) } else { const n = k === 'P' ? 4 : 3; put(n, c, 0); put(n + 12, c, 1) }
    })
    ;[[48, 49, 50], [60, 61, 62], [84, 85, 84]].forEach((row, r) => row.forEach((n, i) => put(n, 1 + i, 2 + r)))
    ;[[52, 53, 54], [64, 65, 66], [88, 89, 88]].forEach((row, r) => row.forEach((n, i) => put(n, 13 + i, 2 + r)))
    put(92, 8, 3); put(104, 8, 4)
    put(27, 0, 3); put(28, 16, 3); put(29, 6, 3); put(94, 10, 3); put(107, 12, 4); put(83, 4, 5)
    put(27, 0, 6); put(29, 3, 8); put(5, 16, 6); put(95, 16, 8); put(29, 12, 2)
    for (let c = 0; c < COLS; c++) if (c < 7 || c > 9) put(c === 0 || c === 10 ? 80 : c === 6 || c === 16 ? 82 : 81, c, 9)
    return { ground, things, people: [{ n: VILLAGER, c: 1, r: 7 }, { n: 96, c: 14, r: 8 }] }
  }
  const SHEET = new Image(), PEOPLE = new Image()
  let loaded = 0
  SHEET.onload = PEOPLE.onload = () => {
    if (++loaded < 2) return
    const g = document.getElementById('town').getContext('2d')
    const tile = (n, x, y, sheet = SHEET) =>
      g.drawImage(sheet, (n % 12) * 16, Math.floor(n / 12) * 16, 16, 16, x, y, 16, 16)
    const town = buildTown()
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) tile(town.ground[r][c], c * 16, r * 16)
    for (const t of town.things) tile(t.n, t.c * 16, t.r * 16)
    g.fillStyle = 'rgba(0, 0, 0, .25)'
    const people = [...town.people, { n: HERO, c: 8, r: 6 }]
    for (const p of people) g.fillRect(p.c * 16 + 4, p.r * 16 + 15, 8, 1)
    for (const p of people) tile(p.n, p.c * 16, p.r * 16, PEOPLE)
    document.title = 'drawn'
  }
  SHEET.src = '${url(path.join(site, 'art/tiny-town.png'))}'
  PEOPLE.src = '${url(path.join(site, 'art/tiny-dungeon.png'))}'
</script>
`

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-og-'))
const card = path.join(dir, 'og.html')
fs.writeFileSync(card, html)
const out = path.join(site, 'og.png')
execFileSync(CHROME, ['--headless=new', '--force-device-scale-factor=1', '--hide-scrollbars',
  '--allow-file-access-from-files', '--virtual-time-budget=3000', '--window-size=1200,630',
  `--screenshot=${out}`, url(card)], { stdio: 'ignore' })
fs.rmSync(dir, { recursive: true, force: true })
console.log('site/og.png')
