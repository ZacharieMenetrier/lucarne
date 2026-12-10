// Used by `npm run build` (the static editor, online or installed, without the server).
// Dev mode goes through `bin/lucarne.mjs`, which wires up the game folder.
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'editor',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true },
})
