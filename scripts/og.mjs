// Draws site/og.png: the picture a link to the landing page shows when it is shared (its
// og:image), 1200 × 630.
//
//   npm run og
//
// The page's own night, title and little town: the town is the landing page's buildTown(),
// read from site/index.html, so the picture never disagrees with the page. Drawn by headless
// Chrome (CHROME names its binary, if it is not the macOS default), as scripts/icons.mjs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const site = path.join(root, 'site')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const url = (file) => 'file://' + file

const page = fs.readFileSync(path.join(site, 'index.html'), 'utf8')
const from = page.indexOf('  function buildTown()'), to = page.indexOf('  let town = null')
if (from < 0 || to < 0) throw new Error('site/index.html: buildTown() not found')
const buildTown = page.slice(from, to)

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
${buildTown}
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
