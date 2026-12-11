// Used by `npm run build` (the static editor, online or installed, without the server), into
// dist/editor/: the landing page takes the site's root (scripts/site.mjs).
// Dev mode goes through `bin/lucarne.mjs`, which wires up the game folder.
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'editor',
  base: './',
  build: { outDir: '../dist/editor', emptyOutDir: true },
})
