// The last step of `npm run build`: the landing page (site/) at the root of dist/, next to
// the editor online, which Vite has built into dist/editor/, with the editor's font added to
// its own (fonts/).
// dist/ is what GitHub Pages serves.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
for (const entry of fs.readdirSync(dist)) {
  if (entry !== 'editor') fs.rmSync(path.join(dist, entry), { recursive: true, force: true })
}
fs.cpSync(path.join(root, 'site'), dist, { recursive: true })
fs.mkdirSync(path.join(dist, 'fonts'), { recursive: true })   // site/fonts/ may have made it
fs.copyFileSync(path.join(root, 'editor/src/fonts/HankenGrotesk-Variable.woff2'), path.join(dist, 'fonts/HankenGrotesk-Variable.woff2'))
console.log('site/ → dist/')
