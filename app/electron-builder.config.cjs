// How the app is packaged (`npm run dist` in app/, run by .github/workflows/release.yml on each
// platform): this repo's engine (its package.json, version included, and its production
// node_modules) with app/main.mjs as Electron's entry.
//
// - Fixed file names, no version in them: the landing page links to
//   releases/latest/download/<name>, which then always is the newest.
// - No asar: Vite serves the editor from real files, and tsc, rolldown are native programs.
// - The Mac app is signed ad hoc ("-"): unsigned, Apple Silicon calls it damaged; ad hoc,
//   macOS asks once to open it anyway (decisions/platforms.md).

const fs = require('node:fs')
const path = require('node:path')

const electronVersion = require('./node_modules/electron/package.json').version
const root = path.join(__dirname, '..')

/**
 * electron-builder always leaves out .d.ts files, whatever `files` says, and two kinds are
 * needed: the engine's types (runtime/lucarne.d.ts, copied into every game) and TypeScript's
 * own (tsc reads its lib.*.d.ts). They are put back once the app is packed, before signing.
 */
function putBackTypes({ appOutDir, packager }) {
  const app = process.platform === 'darwin'
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'app')
    : path.join(appOutDir, 'resources', 'app')
  const copy = (rel) => fs.copyFileSync(path.join(root, rel), path.join(app, rel))
  copy('runtime/lucarne.d.ts')
  const tsLib = path.join('node_modules', '@typescript', `typescript-${process.platform}-${process.arch}`, 'lib')
  for (const name of fs.readdirSync(path.join(root, tsLib))) if (name.endsWith('.d.ts')) copy(path.join(tsLib, name))
}

module.exports = {
  appId: 'io.github.zachariemenetrier.lucarne',
  productName: 'Lucarne',
  electronVersion,
  extraMetadata: { main: 'app/main.mjs' },
  asar: false,
  afterPack: putBackTypes,
  icon: 'app/icon.png',
  // The repo's root is the app: a folder named app/ would be taken for it otherwise.
  directories: { app: '.', output: 'release' },
  files: [
    'package.json',
    'app/main.mjs',
    'app/update.mjs',
    'app/preload.cjs',
    'app/hub.html',
    'app/icon.png',
    'server/**',
    'editor/**',
    'runtime/**',
    'docs/**',
    '!**/AGENTS.md',
    '!**/CLAUDE.md',
    '!**/*.d.mts',
  ],
  mac: {
    target: [{ target: 'dmg', arch: 'arm64' }, { target: 'zip', arch: 'arm64' }],
    identity: '-',
    // Hardened runtime is for notarized apps; signed ad hoc, it stops the app from loading Electron.
    hardenedRuntime: false,
    category: 'public.app-category.developer-tools',
    artifactName: 'Lucarne-mac.${ext}',
  },
  dmg: { artifactName: 'Lucarne-mac.${ext}' },
  win: { target: [{ target: 'nsis', arch: 'x64' }], artifactName: 'Lucarne-windows.${ext}' },
  nsis: { oneClick: true, runAfterFinish: true, artifactName: 'Lucarne-windows.${ext}' },
  linux: { target: [{ target: 'AppImage', arch: 'x64' }], category: 'Development', artifactName: 'Lucarne-linux.${ext}' },
}
