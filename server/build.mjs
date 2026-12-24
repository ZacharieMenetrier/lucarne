// Builds the game's code: actors/**/*.ts, services/**/*.ts, code/ and render.ts (TypeScript) →
// game.js (JavaScript), in the game folder, then type-checks it.
//
// The browser cannot run TypeScript. `lucarne dev` rebuilds game.js whenever a TypeScript
// file in actors/, services/ or code/ changes; game.js is committed with the game, and the
// editor without the server plays that file.
//
// A build has three layers of checks, each blocking:
//   1. the rules of rules.mjs (no async, no Math.random, no endless loop without a yield…),
//   2. the bundle itself (rolldown: imports that resolve, syntax),
//   3. tsc (gametypes.mjs): a game with a type error is built, but never plays; so is a game
//      whose shaders (shaders/) have a mistake, listed with the type errors (shaders.mjs).
//
// The entry is made here, not written by the game: it imports the default export of every
// actors/<name>.ts and services/<name>.ts and exports them by file name, `actors` and
// `services`, and what render.ts exports (`render`, its `values`) when the game has its own
// pipeline. The engine
// registers them once game.js is imported (runtime/engine.ts).
//
// game.js contains only the game's code. `import … from 'lucarne'` reads the engine the editor
// provides when it starts the game (globalThis.__lucarne), so a game always runs on the engine
// of the editor that plays it. Its source map is kept in memory, never written: the editor
// asks for it to show where an error happened (GET /__lucarne/build/map).

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { rolldown } from 'rolldown'
import { shaderErrors, textFileErrors, typeCheck, writeGameTypes } from './gametypes.mjs'
import { listFiles } from './gamefiles.mjs'
import { ACTORS_DIR, GAME_CODE_FILE, RENDER_FILE, SERVICES_DIR, SETTINGS_FILE, SHADERS_DIR, TEXTS_FILE, TILES_DIR, classFile, isCodeSource } from './layout.mjs'
import { NAME_RE, NAME_RULE } from './names.mjs'
import { replaceFile } from './replace.mjs'
import { checkRules, formatErrors, gameSources } from './rules.mjs'

const HEADER = `// Built by \`lucarne dev\` from actors/, services/ and code/. Do not edit: changes are overwritten.`

const engineGlobal = {
  name: 'lucarne-engine',
  resolveId(id) {
    if (id === 'lucarne') return '\0lucarne'
  },
  load(id) {
    if (id === '\0lucarne') return 'module.exports = globalThis.__lucarne'
  },
}

/** The module game.js starts from: it exists only in the build. */
const ENTRY_ID = '\0lucarne-entry'

/** The game's actors or its services among its sources, each `{ name, file }`, by name; throws on a name maps could not use. */
function classFiles(sources, kind) {
  const found = sources.flatMap((file) => {
    const c = classFile(file)
    return c?.kind === kind ? [{ name: c.name, file }] : []
  })
  for (const { name, file } of found) {
    if (!NAME_RE.test(name)) throw new Error(`${file}: the file name of ${kind === 'actor' ? 'an actor' : 'a service'} is ${NAME_RULE} (it is the name maps and errors know it by).`)
  }
  return found.sort((a, b) => (a.name < b.name ? -1 : 1))
}

/** The entry: every actor and service, by file name. */
function gameEntry(gameDir, actors, services) {
  return {
    name: 'lucarne-entry',
    resolveId(id) {
      if (id === ENTRY_ID) return id
    },
    load(id) {
      if (id !== ENTRY_ID) return
      const lines = []
      const list = (found, prefix) => {
        found.forEach(({ file }, i) => lines.push(`import ${prefix}${i} from ${JSON.stringify(path.join(gameDir, file))}`))
        return found.map(({ name }, i) => `${JSON.stringify(name)}: ${prefix}${i}`).join(', ')
      }
      const a = list(actors, 'a')
      const s = list(services, 's')
      lines.push(`export const actors = { ${a} }`, `export const services = { ${s} }`)
      // The game's own pipeline, drawn with in place of the engine's (runtime/engine.ts).
      // Everything it exports: `values` is there only when it declares some.
      if (fs.existsSync(path.join(gameDir, RENDER_FILE))) lines.push(`export * from ${JSON.stringify(path.join(gameDir, RENDER_FILE))}`)
      return `${lines.join('\n')}\n`
    },
  }
}

/**
 * @param {string} gameDir
 * @param {{ info(msg: string): void, error(msg: string): void }} logger
 */
export function gameBuilder(folder, logger) {
  // Absolute and real: the entry imports each file by its path (a relative one would be left
  // unresolved), and the source map names files relative to it (a link, /var for /private/var
  // on macOS, would make every path climb out and back).
  const gameDir = fs.existsSync(folder) ? fs.realpathSync(path.resolve(folder)) : path.resolve(folder)
  let running = null
  let again = false
  let lastError = null
  let lastTypes = ''
  /** The source map of the last game.js built, kept in memory. */
  let map = null

  async function buildOnce() {
    try {
      const sources = gameSources(gameDir)
      const actors = classFiles(sources, 'actor')
      const services = classFiles(sources, 'service')
      if (!sources.length) {
        return { ok: false, missing: true, error: `No ${ACTORS_DIR}/, ${SERVICES_DIR}/ or code/ file in the game folder.` }
      }
      const broken = checkRules(gameDir)
      if (broken.length) throw new Error(formatErrors(broken))
      const bundle = await rolldown({
        input: ENTRY_ID,
        cwd: gameDir,
        plugins: [engineGlobal, gameEntry(gameDir, actors, services)],
        logLevel: 'silent',
        platform: 'browser',
      })
      try {
        // The header as a banner, so that the source map counts its line.
        const { output } = await bundle.generate({ format: 'esm', sourcemap: 'hidden', banner: HEADER, file: path.join(gameDir, GAME_CODE_FILE) })
        const code = output[0].code
        map = output[0].map ? { ...JSON.parse(output[0].map.toString()), sources: output[0].map.sources.map((s) => relative(gameDir, s)) } : null
        const out = path.join(gameDir, GAME_CODE_FILE)
        const previous = await fsp.readFile(out, 'utf8').catch(() => null)
        // Same content: leave the file alone (no needless change for git).
        if (previous !== code) {
          const tmp = path.join(gameDir, `.${GAME_CODE_FILE}.${process.pid}.tmp`)
          await fsp.writeFile(tmp, code)
          await replaceFile(tmp, out)
          logger.info(`[lucarne] ${GAME_CODE_FILE} rebuilt`)
        }
      } finally {
        await bundle.close()
      }
      if (lastError) logger.info(`[lucarne] game code fixed`)
      lastError = null
      // Every time: the game's tags (game.json) and tilesets are in its types.
      tilesets = await tilesetList()
      await writeGameTypes(gameDir)
      const typeErrors = [...(await shaderErrors(gameDir)), ...(await textFileErrors(gameDir)), ...(await typeCheck(gameDir))]
      const types = formatErrors(typeErrors)
      if (types !== lastTypes) {
        if (typeErrors.length) logger.error(`[lucarne] the game has ${typeErrors.length} error${typeErrors.length === 1 ? '' : 's'} to fix, in its code's types, its texts or its shaders (it plays once there are none):\n${types}`)
        else if (lastTypes) logger.info('[lucarne] errors fixed')
      }
      lastTypes = types
      return { ok: true, typeErrors }
    } catch (err) {
      const error = cleanError(err, gameDir)
      if (error !== lastError) logger.error(`[lucarne] the game's code does not build:\n${error}`)
      lastError = error
      return { ok: false, error }
    }
  }

  /** Builds now; if a build is already running, waits for it and builds again after. */
  function build() {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      let result
      do {
        again = false
        result = await buildOnce()
      } while (again)
      running = null
      return result
    })()
    return running
  }

  let timer = null

  /** The game's tilesets at the last build or change: their names are in its types. */
  let tilesets = null

  /** The tilesets' names, as one text. */
  async function tilesetList() {
    // Without their groups: moving one to a group changes no name.
    const names = (await listFiles(gameDir, TILES_DIR)).map((n) => path.posix.basename(n))
    return names.filter((n) => n.endsWith('.png')).sort().join('\n')
  }

  /** A file of the game folder changed (or came, or went, `rel` with "/"): rebuilds soon
   * when it is code, game.json (its tags are in the game's types), texts.json (its texts are
   * too), a shader (its values are
   * too), or a tileset that came or went (their names are too; one drawn on changes nothing there). */
  function changed(rel) {
    if (rel.startsWith(`${TILES_DIR}/`) && rel.endsWith('.png')) {
      void tilesetList().then((list) => {
        if (list === tilesets) return
        tilesets = list
        soon()
      })
      return
    }
    if (!isCodeSource(rel) && rel !== SETTINGS_FILE && rel !== TEXTS_FILE && !(rel.startsWith(`${SHADERS_DIR}/`) && rel.endsWith('.glsl'))) return
    soon()
  }

  function soon() {
    clearTimeout(timer)
    timer = setTimeout(() => void build(), 80)
  }

  /** The source map of the last game.js built (its sources relative to the game folder), or null. */
  function sourceMap() {
    return map
  }

  return { build, changed, sourceMap }
}

/** A path of the source map, relative to the game folder ("actors/hero.ts"). */
function relative(gameDir, source) {
  const abs = path.isAbsolute(source) ? source : path.resolve(gameDir, source)
  return path.relative(gameDir, abs).split(path.sep).join('/')
}

function cleanError(err, gameDir) {
  return String(err?.message ?? err)
    .replace(/\x1b\[[0-9;]*m/g, '') // terminal colors
    .replace(/^Build failed with \d+ errors?:\s*/, '')
    .split(gameDir + path.sep)
    .join('')
    .trim()
}
