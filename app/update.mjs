// Updating the app: the newest GitHub Release holds the whole app for each system, under a
// fixed name (electron-builder.config.cjs). Updating downloads it and puts it in place of this
// one, then starts it. There is no update service: Electron's needs a signed Mac app.
//
// - Mac: the zip, unpacked next to the app's data; this Lucarne.app goes to the Trash (a way
//   back), the new one takes its place. Downloaded by the app, it is not quarantined: macOS
//   does not ask again. An app run from Downloads runs from a read-only copy (App
//   Translocation) and cannot be replaced: it says to move it to Applications.
// - Windows: the installer, run once the app has quit; it installs over it and starts it.
// - Linux: the AppImage, written over the one running (process.env.APPIMAGE).

import { app, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const REPO = 'ZacharieMenetrier/lucarne'
const ASSET = { darwin: 'Lucarne-mac.zip', win32: 'Lucarne-windows.exe', linux: 'Lucarne-linux.AppImage' }[process.platform]

/** The newest release: { version, url } (url: this system's app), or null. */
export async function latestRelease() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) return null
  const release = await res.json()
  const asset = release.assets?.find((a) => a.name === ASSET)
  if (!asset || typeof release.tag_name !== 'string') return null
  return { version: release.tag_name.replace(/^v/, ''), url: asset.browser_download_url }
}

/** Downloads the newest app and restarts into it. `progress` gets 0 to 1. */
export async function installUpdate(progress) {
  const release = await latestRelease()
  if (!release) throw new Error('No update could be found. Check the connection, then try again.')
  const dir = path.join(app.getPath('userData'), 'update')
  await fsp.rm(dir, { recursive: true, force: true })
  await fsp.mkdir(dir, { recursive: true })

  if (process.platform === 'darwin') {
    const bundle = path.resolve(process.execPath, '..', '..', '..')
    if (bundle.includes('/AppTranslocation/')) throw new Error('Move Lucarne to the Applications folder, open it from there, then update.')
    const zip = path.join(dir, ASSET)
    await download(release.url, zip, progress)
    await run('ditto', ['-x', '-k', zip, dir])
    const fresh = path.join(dir, 'Lucarne.app')
    await shell.trashItem(bundle)
    // Same disk: a move. Elsewhere: a copy.
    await fsp.rename(fresh, bundle).catch(() => run('ditto', [fresh, bundle]))
    app.relaunch()
    app.exit(0)
  } else if (process.platform === 'win32') {
    const installer = path.join(dir, ASSET)
    await download(release.url, installer, progress)
    spawn(installer, [], { detached: true, stdio: 'ignore' }).unref()
    app.quit()
  } else {
    const target = process.env.APPIMAGE
    if (!target) throw new Error('Only the AppImage updates itself: download the new one from the website.')
    const next = path.join(path.dirname(target), `.${path.basename(target)}.new`)
    await download(release.url, next, progress)
    await fsp.chmod(next, 0o755)
    await fsp.rename(next, target)
    app.relaunch({ execPath: target })
    app.exit(0)
  }
}

async function download(url, file, progress) {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`The download failed (${res.status}). Try again later.`)
  const total = Number(res.headers.get('content-length')) || 0
  let done = 0
  const body = Readable.fromWeb(res.body)
  body.on('data', (chunk) => {
    done += chunk.length
    if (total) progress(done / total)
  })
  await pipeline(body, fs.createWriteStream(file))
}

function run(cmd, args) {
  return new Promise((resolve, reject) => execFile(cmd, args, (err) => (err ? reject(err) : resolve())))
}
