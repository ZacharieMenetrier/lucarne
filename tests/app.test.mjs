// The desktop app's names: what a release holds (app/electron-builder.config.cjs) is what the app
// updates itself from (app/update.mjs) and what the landing page gives (site/index.html). A name
// changed in one of them alone would leave everyone's app unable to update, with nothing to say so.
import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const read = (file) => fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8')

it('the files of a release have one name each, wherever they are named', () => {
  const config = read('app/electron-builder.config.cjs')
  const made = new Set([...config.matchAll(/artifactName: '(Lucarne-\w+)\.\$\{ext\}'/g)].map((m) => m[1]))
  expect([...made].sort()).toEqual(['Lucarne-linux', 'Lucarne-mac', 'Lucarne-windows'])

  const named = (file) => [...new Set([...read(file).matchAll(/Lucarne-\w+\.\w+/g)].map((m) => m[0]))].sort()
  expect(named('app/update.mjs')).toEqual(['Lucarne-linux.AppImage', 'Lucarne-mac.zip', 'Lucarne-windows.exe'])
  expect(named('site/index.html')).toEqual(['Lucarne-linux.AppImage', 'Lucarne-mac.dmg', 'Lucarne-windows.exe'])
  // The kinds of file they name are made: the Mac's zip to update from, and the disk image to install.
  for (const kind of ['zip', 'dmg', 'nsis', 'AppImage']) expect(config).toMatch(new RegExp(`target: '${kind}'`))
})
