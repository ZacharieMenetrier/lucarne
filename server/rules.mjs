// The rules a game's code is checked against before it builds: what would otherwise fail later,
// quietly or far from its cause. Each is an error that blocks the build, with `file:line:col`
// and what to do instead, shown where build errors show (the editor and the terminal).
//
// - No async: game code waits with scripts (function*), never with promises.
// - No foreign time, randomness, storage or screen: the engine owns them, so that a game plays
//   the same on every display and from the same seed.
// - No console: `log()` shows in Play who logged and when.
// - No endless loop without a yield: it would freeze the game.
// - Services are services/<name>.ts, actors actors/<name>.ts, in any folders inside, each its default export.
// - In actors/ and services/, the class is named after its file in PascalCase.
// - render.ts, a game's own pipeline, exports `function render(frame: Frame)`.
// - Text imports point to documents in code/, where changing one rebuilds the game.
//
// Every .ts file of actors/, services/ and code/, and render.ts, is read and parsed with rolldown's own parser
// (the one the build uses), imported or not: tsc checks them all too.

import fs from 'node:fs'
import path from 'node:path'
import { parseAst } from 'rolldown/parseAst'
import { ACTORS_DIR, CODE_DIR, CODE_ROOTS, ENGINE_RENDER_FILE, RENDER_FILE, SERVICES_DIR, TEXT_EXTENSION, classFile } from './layout.mjs'
import { className } from './names.mjs'

/** Names a game's code may not reach (unless the file declares its own): what each is instead. */
const FOREIGN = new Map([
  ['Date', 'time'],
  ['performance', 'time'],
  ['setTimeout', 'time'],
  ['setInterval', 'time'],
  ['requestAnimationFrame', 'time'],
  ['queueMicrotask', 'time'],
  ['Promise', 'time'],
  ['fetch', 'storage'],
  ['XMLHttpRequest', 'storage'],
  ['WebSocket', 'storage'],
  ['window', 'screen'],
  ['document', 'screen'],
  ['globalThis', 'screen'],
  ['localStorage', 'storage'],
  ['sessionStorage', 'storage'],
  ['indexedDB', 'storage'],
])

/** Keys of a node that hold types only: never walked (a `Date` there is a type, not a use). */
const TYPE_KEYS = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeArguments', 'implements'])
const TYPE_ONLY = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSDeclareFunction', 'TSModuleDeclaration', 'TSImportEqualsDeclaration'])
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement'])

/** The files with an ending in a folder of the game, and in its subfolders, relative to the game ("code/a/b.ts"). */
function filesIn(gameDir, dir, ending) {
  const out = []
  const walk = (rel) => {
    const abs = path.join(gameDir, rel)
    if (!fs.existsSync(abs)) return
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue
      const r = `${rel}/${e.name}`
      if (e.isDirectory()) walk(r)
      else if (e.name.endsWith(ending) && !e.name.endsWith('.d.ts')) out.push(r)
    }
  }
  walk(dir)
  return out.sort()
}

/** Every source file the rules read: actors/, services/ and code/, then render.ts when the game has its own pipeline. */
export function gameSources(gameDir) {
  const files = [ACTORS_DIR, SERVICES_DIR, CODE_DIR].flatMap((d) => filesIn(gameDir, d, '.ts'))
  if (fs.existsSync(path.join(gameDir, RENDER_FILE))) files.push(RENDER_FILE)
  return files
}

/** The folders inside actors/, services/, code/ and shaders/, empty ones too ("actors/enemies"), sorted. */
export function codeFolders(gameDir) {
  const out = []
  const walk = (rel) => {
    const abs = path.join(gameDir, rel)
    if (!fs.existsSync(abs)) return
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      out.push(`${rel}/${e.name}`)
      walk(`${rel}/${e.name}`)
    }
  }
  for (const dir of CODE_ROOTS) walk(dir)
  return out.sort()
}

/** Every text the game's code may import: the .txt files of code/. */
export function gameTexts(gameDir) {
  return filesIn(gameDir, CODE_DIR, TEXT_EXTENSION)
}

/**
 * Checks every source of the game against the rules. Returns the errors, sorted by file and
 * position, each `{ file, line, col, message }` (line and column from 1).
 */
export function checkRules(gameDir) {
  const errors = []
  const classNames = new Map()
  for (const file of gameSources(gameDir)) {
    const text = fs.readFileSync(path.join(gameDir, file), 'utf8')
    const at = lineCol(text)
    const report = (pos, message) => errors.push({ file, ...at(pos), message })
    let ast
    try {
      ast = parseAst(text, { lang: 'ts', sourceType: 'module' }, file)
    } catch (err) {
      // Without semicolons, a field just before a function* is multiplied by it: `pick = 0`
      // then `*choose()` reads `pick = 0 * choose()`. Said plainly, rather than as the parser's
      // "',' expected".
      const hazard = /^[ \t]*(?:(?:private|public|protected|readonly|static|declare)\s+)*#?[A-Za-z_$][\w$]*\??(?:\s*:[^=\n]*)?\s*=[^\n;]*?\n(?:[ \t]*\n)*([ \t]*)\*/m.exec(text)
      if (hazard) report(hazard.index + hazard[0].length - 1, 'This field is followed by a function*, whose * multiplies it: end the field with a ; (or move the function* above it).')
      else report(typeof err?.pos === 'number' ? err.pos : 0, String(err?.message ?? err).split('\n').find((l) => l && !/^Parse failed/.test(l)) ?? 'This file does not parse.')
      continue
    }
    checkFile(ast, gameDir, file, report)
    if (file === RENDER_FILE) {
      if (!exportsRender(ast)) report(0, `${RENDER_FILE} is the game's own pipeline: it exports \`function render(frame: Frame)\`, as ${ENGINE_RENDER_FILE} does (copy that file to start from it).`)
      continue
    }
    const found = classFile(file)
    if (!found) continue
    const { kind, name } = found
    const cls = defaultClass(ast)
    if (!/^[a-z]/.test(name)) report(0, `${file}: the file name of an ${kind === 'actor' ? 'actor' : 'service'} starts with a letter (it is the name of its class, in PascalCase).`)
    if (!cls) {
      report(0, kind === 'actor'
        ? `${file} must end with \`export default class ${className(name)} extends Actor\` (or a class extending one). A helper goes in code/.`
        : `A service is services/<name>.ts, its default export extending Service: \`export default class ${className(name)} extends Service\`. A helper goes in code/.`)
      continue
    }
    if (!cls.superClass) report(cls.start, kind === 'actor' ? `${file}: its class extends Actor (or a class extending one).` : `A service is services/<name>.ts, its default export extending Service.`)
    const want = className(name)
    if (!cls.id) report(cls.start, `${file} exports a class without a name: name it ${want} (the class is named after its file).`)
    else if (cls.id.name !== want) report(cls.id.start, `${file} exports class ${cls.id.name}: name it ${want} (the class is named after its file).`)
    const twin = classNames.get(`${kind} ${want}`)
    if (twin) report(cls.id?.start ?? cls.start, `${file} and ${twin} both give the class ${want}: rename one of the files.`)
    else classNames.set(`${kind} ${want}`, file)
  }
  return errors.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.col - b.col))
}

/** Does the module export a function named render (`export function render`, or a const)? */
function exportsRender(ast) {
  for (const n of ast.body) {
    if (n.type !== 'ExportNamedDeclaration') continue
    const d = n.declaration
    if (d?.type === 'FunctionDeclaration' && d.id?.name === 'render') return true
    if (d?.type === 'VariableDeclaration' && d.declarations.some((v) => v.id.type === 'Identifier' && v.id.name === 'render')) return true
    if (!d && !n.source && n.specifiers.some((s) => (s.exported.name ?? s.exported.value) === 'render')) return true
  }
  return false
}

/** The default-exported class of a module, or null. */
function defaultClass(ast) {
  for (const n of ast.body) {
    if (n.type !== 'ExportDefaultDeclaration') continue
    const d = n.declaration
    if (d && (d.type === 'ClassDeclaration' || d.type === 'ClassExpression')) return d
    return null
  }
  return null
}

/** Checks one module: async, foreign names, endless loops, services outside services/. */
function checkFile(ast, gameDir, file, report) {
  const declared = new Set()
  collectDeclared(ast, declared)
  const inServices = file.startsWith(`${SERVICES_DIR}/`)
  walk(ast, null, null, (node, parent, key) => {
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        // A method is reported where it is named: its function starts at its parameters.
        if (node.async) report(key === 'value' && parent && (parent.type === 'MethodDefinition' || parent.type === 'Property') ? parent.start : node.start, 'Game code has no async: use a script (function*) and yield wait(), press(), tap(), until() or a signal.')
        break
      case 'AwaitExpression':
        report(node.start, 'Game code has no async: use a script (function*) and yield wait(), press(), tap(), until() or a signal.')
        break
      case 'ForOfStatement':
        if (node.await) report(node.start, 'Game code has no async: use a script (function*) and yield wait(), press(), tap(), until() or a signal.')
        break
      case 'ClassDeclaration':
      case 'ClassExpression':
        if (!inServices && node.superClass?.type === 'Identifier' && node.superClass.name === 'Service') {
          report(node.start, 'A service is services/<name>.ts, its default export extending Service: services live in services/.')
        }
        break
      case 'Identifier':
        checkName(node, parent, key, declared, report)
        break
      case 'ImportDeclaration':
      case 'ImportExpression':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
        checkTextImport(node.source, gameDir, file, report)
        break
    }
    if (endless(node) && !exits(node.body)) report(node.start, 'This loop never yields and would freeze the game: add yield wait() inside it.')
  })
}

function checkTextImport(source, gameDir, file, report) {
  const from = source?.value
  if (typeof from !== 'string' || !from.endsWith(TEXT_EXTENSION)) return
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), from))
  if (!/^\.\.?\//.test(from) || !target.startsWith(`${CODE_DIR}/`)) {
    report(source.start, `Text imports live in ${CODE_DIR}/. Move the document there and import it by relative path.`)
  } else if (!fs.statSync(path.join(gameDir, target), { throwIfNoEntry: false })?.isFile()) {
    report(source.start, `Text import ${from} needs a file at ${target}.`)
  }
}

/** A free reference to a name the engine owns (Math.random, Date…): an error, unless the file declares it. */
function checkName(node, parent, key, declared, report) {
  if (!parent) return
  // Not a reference: a property's name, an object's key, a label.
  if ((parent.type === 'MemberExpression' && key === 'property' && !parent.computed) || (key === 'key' && !parent.computed) || parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement') return
  if (parent.type === 'ImportSpecifier' || parent.type === 'ImportDefaultSpecifier' || parent.type === 'ImportNamespaceSpecifier' || parent.type === 'ExportSpecifier') return
  const name = node.name
  if (declared.has(name)) return
  if (name === 'Math' && parent.type === 'MemberExpression' && key === 'object') {
    const p = parent.property
    if (!parent.computed && p.type === 'Identifier' && p.name === 'random') report(parent.start, 'Math.random breaks replays: use random() from lucarne.')
    return
  }
  if (name === 'console') report(node.start, "console is not available to games: use log() from lucarne, shown in Play's Log.")
  if (FOREIGN.has(name)) report(node.start, `${name} is not available to games: the engine owns time, storage and the screen.`)
}

/** Every name the file declares, anywhere in it: a reference to one of them is the file's own. */
function collectDeclared(ast, out) {
  const bind = (p) => {
    if (!p) return
    switch (p.type) {
      case 'Identifier':
        out.add(p.name)
        break
      case 'ObjectPattern':
        for (const q of p.properties) bind(q.type === 'RestElement' ? q.argument : q.value)
        break
      case 'ArrayPattern':
        for (const q of p.elements) bind(q)
        break
      case 'AssignmentPattern':
        bind(p.left)
        break
      case 'RestElement':
        bind(p.argument)
        break
      case 'TSParameterProperty':
        bind(p.parameter)
        break
    }
  }
  walk(ast, null, null, (n) => {
    if (n.type === 'VariableDeclarator') bind(n.id)
    else if (FUNCTIONS.has(n.type)) {
      if (n.id) out.add(n.id.name)
      for (const p of n.params) bind(p)
    } else if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') {
      if (n.id) out.add(n.id.name)
    } else if (n.type === 'CatchClause') bind(n.param)
    else if (n.type === 'ImportSpecifier' || n.type === 'ImportDefaultSpecifier' || n.type === 'ImportNamespaceSpecifier') out.add(n.local.name)
  })
}

/** Is it a loop whose condition is always true: for (;;), while (true), do … while (true)? */
function endless(n) {
  if (n.type === 'ForStatement') return n.test === null || isTrue(n.test)
  if (n.type === 'WhileStatement' || n.type === 'DoWhileStatement') return isTrue(n.test)
  return false
}

function isTrue(t) {
  return t && t.type === 'Literal' && t.value === true
}

/**
 * Does a loop's body ever leave it or wait: a yield, a return, a throw, or a break that leaves
 * it? Functions inside it do not count (their yields are theirs).
 */
function exits(body) {
  let found = false
  const visit = (n, loops, labels) => {
    if (found || !n || typeof n.type !== 'string') return
    if (FUNCTIONS.has(n.type) || TYPE_ONLY.has(n.type)) return
    switch (n.type) {
      case 'YieldExpression':
      case 'ReturnStatement':
      case 'ThrowStatement':
        found = true
        return
      case 'BreakStatement':
        if (n.label ? !labels.has(n.label.name) : loops === 0) found = true
        return
      case 'ClassBody':
        return
    }
    const inner = LOOPS.has(n.type) || n.type === 'SwitchStatement' ? loops + 1 : loops
    const named = n.type === 'LabeledStatement' ? new Set([...labels, n.label.name]) : labels
    for (const [k, v] of Object.entries(n)) {
      if (TYPE_KEYS.has(k) || k === 'parent') continue
      if (Array.isArray(v)) for (const c of v) visit(c, inner, named)
      else if (v && typeof v === 'object') visit(v, inner, named)
    }
  }
  visit(body, 0, new Set())
  return found
}

/** Walks every node that is not a type, calling `fn(node, parent, key)`. */
function walk(node, parent, key, fn) {
  if (!node || typeof node.type !== 'string' || TYPE_ONLY.has(node.type)) return
  fn(node, parent, key)
  for (const [k, v] of Object.entries(node)) {
    if (TYPE_KEYS.has(k)) continue
    if (Array.isArray(v)) for (const c of v) walk(c, node, k, fn)
    else if (v && typeof v === 'object' && typeof v.type === 'string') walk(v, node, k, fn)
  }
}

/** A function giving the line and column (from 1) of an offset in `text`. */
function lineCol(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return (pos) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= pos) lo = mid
      else hi = mid - 1
    }
    return { line: lo + 1, col: pos - starts[lo] + 1 }
  }
}

/** Errors as text: `file:line:col message`, one per line. */
export function formatErrors(errors) {
  return errors.map((e) => `${e.file}:${e.line}:${e.col} ${e.message}`).join('\n')
}
