// Builds the Android player (android/) into server/android-player.apk, which every game's Android
// app is made from (server/android.mjs). The file is committed, so that nobody who makes a game,
// or works on the rest of the engine, needs Android's tools: only a change to android/ does.
//
//   npm run android
//
// Needs the Android SDK (a platform and its build tools) and a JDK: Android Studio has both, and
// is looked for where it installs them. ANDROID_HOME and JAVA_HOME name others.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAYER_APK } from '../server/android.mjs'
import { unzip, zipOf } from '../server/zip.mjs'

/** Android 8: the first whose icons have two layers, and whose WebView is updated on its own. */
const MIN_SDK = 26
/** Android 16: what Google Play asks of a new app. */
const TARGET_SDK = 36

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'android')
const windows = process.platform === 'win32'
const exe = windows ? '.exe' : ''

/** The first of these folders that exists. */
function found(what, places) {
  const place = places.find((p) => p && fs.existsSync(p))
  if (!place) throw new Error(`${what} was not found: install Android Studio.`)
  return place
}

/** The newest of the versions installed in a folder of the SDK ("36.0.0", "android-36"). */
function newest(dir) {
  const names = fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return path.join(dir, names.at(-1))
}

const home = os.homedir()
const sdk = found('The Android SDK', [process.env.ANDROID_HOME, path.join(process.env.LOCALAPPDATA ?? home, 'Android', 'Sdk'), path.join(home, 'Library', 'Android', 'sdk'), path.join(home, 'Android', 'Sdk')])
const jdk = found('A JDK', [process.env.JAVA_HOME, 'C:/Program Files/Android/Android Studio/jbr', '/Applications/Android Studio.app/Contents/jbr/Contents/Home', '/opt/android-studio/jbr'])
const tools = newest(path.join(sdk, 'build-tools'))
const android = path.join(newest(path.join(sdk, 'platforms')), 'android.jar')

const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' })
const aapt = path.join(tools, `aapt2${exe}`)
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lucarne-android-'))
try {
  const resources = path.join(work, 'resources.zip')
  const classes = path.join(work, 'classes')
  const apk = path.join(work, 'player.apk')
  run(aapt, 'compile', '--dir', path.join(source, 'res'), '-o', resources)
  run(aapt, 'link', '-I', android, '--manifest', path.join(source, 'AndroidManifest.xml'), '-o', apk,
    '--min-sdk-version', `${MIN_SDK}`, '--target-sdk-version', `${TARGET_SDK}`, resources)
  run(path.join(jdk, 'bin', `javac${exe}`), '-source', '8', '-target', '8', '-Xlint:-options', '-encoding', 'UTF-8',
    '-bootclasspath', android, '-d', classes, path.join(source, 'src', 'lucarne', 'player', 'MainActivity.java'))
  const compiled = path.join(classes, 'lucarne', 'player')
  // d8 is a Java program: started directly, as its .bat would split paths at their spaces.
  run(path.join(jdk, 'bin', `java${exe}`), '-cp', path.join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release',
    '--min-api', `${MIN_SDK}`, '--lib', android, '--output', work, ...fs.readdirSync(compiled).map((f) => path.join(compiled, f)))

  // Always the same date: the same source gives the same file, and no change to commit.
  const entries = [...unzip(fs.readFileSync(apk)), ['classes.dex', fs.readFileSync(path.join(work, 'classes.dex'))]]
  fs.writeFileSync(PLAYER_APK, zipOf(entries, { date: new Date(2026, 0, 1), stored: ['resources.arsc'] }))
  for (const [name, data] of entries) console.log(`${String(data.length).padStart(8)}  ${name}`)
  console.log(`${path.relative(process.cwd(), PLAYER_APK)}: ${fs.statSync(PLAYER_APK).size} bytes`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
