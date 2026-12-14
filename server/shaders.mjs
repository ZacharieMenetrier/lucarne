// A shader file, `shaders/<name>.glsl`, read: the one reader of the format, for the server (the
// game's types, its checks before Play), the editor and the runtime (what WebGL2 compiles).
//
//   // Smoke, rising.
//   uniform float density = 0.5;
//   uniform vec4 tint = vec4(0.8, 0.8, 0.9, 1.0);
//   uniform sampler2D mask;
//
//   vec4 draw(vec2 at) { … }
//
// GLSL ES 3.00 with one function, `vec4 draw(vec2 at)`; the engine puts its prelude in front
// (runtime/shaders/lucarne.glsl) and a `main` after. A uniform is one of the shader's values,
// one per line, its default after `=` as desktop GLSL writes it: that default is stripped
// before compiling (WebGL2 refuses it), the line kept, so a compiler's line numbers are the
// file's. Without a default, a value is zero (false, transparent black). A `sampler2D` is an
// input: a sprite, or in a pass another target; it has no default.
//
// Values are not GL uniforms: each quad carries its shader's values in 16 numbers (four vec4s,
// see runtime/gpu/glsl.ts), so that things drawn with one shader and different values stay in
// one draw call. A vec3 or vec4 never goes across two of the four: `at` says where each starts.
//
// Mistakes are errors with the file's line and column, as tsc's are, so they block Play in the
// same list; what only a GLSL compiler finds is found by the editor's WebGL2 before Play.

import { NAME_RE, NAME_RULE } from './names.mjs'

/** How many numbers a quad carries for its shader's values. */
export const VALUE_FLOATS = 16

/** The name of the engine's prelude, which no shader of a game may take. */
export const PRELUDE = 'lucarne'

/** Each type a value may have, the numbers it takes, and its type in a game's code. */
export const VALUE_TYPES = {
  float: { size: 1, ts: 'number' },
  int: { size: 1, ts: 'number' },
  bool: { size: 1, ts: 'boolean' },
  vec2: { size: 2, ts: '{ x: number; y: number }' },
  vec3: { size: 3, ts: 'string' },
  vec4: { size: 4, ts: 'string' },
  sampler2D: { size: 0, ts: 'Sprite' },
}

const TYPE_LIST = 'float, int, bool, vec2, vec3, vec4 or sampler2D'
const UNIFORM_LINE = /^(\s*)uniform\s+(?:(lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(?:=\s*([^;]*?)\s*)?;\s*$/
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
const INTEGER = /^[-+]?\d+$/
const DRAW = /\bvec4\s+draw\s*\(\s*(?:in\s+)?(?:(?:lowp|mediump|highp)\s+)?vec2\s+\w+\s*\)/

/**
 * Reads a shader file. `name` is its file's name (`smoke` for shaders/smoke.glsl).
 * → { source, values, inputs, errors }: `source` the file as WebGL2 compiles it (defaults
 * stripped, every line where it was), `values` each `{ name, type, at, value }` (`value` its
 * default as numbers), `inputs` the names of its sampler2D uniforms, `errors` each
 * `{ line, col, message }` (none: the file is right, as far as it is read here).
 */
export function parseShader(name, text) {
  const errors = []
  const fail = (line, col, message) => errors.push({ line, col, message })
  if (name === PRELUDE) fail(1, 1, `"${PRELUDE}" is the engine's prelude (lucarne/shaders/${PRELUDE}.glsl): name this shader otherwise.`)
  else if (!NAME_RE.test(name)) fail(1, 1, `A shader's file name is ${NAME_RULE}: rename shaders/${name}.glsl.`)

  const lines = text.split('\n')
  const bare = withoutComments(text).split('\n')
  const values = []
  const inputs = []
  let next = 0
  bare.forEach((line, i) => {
    const word = /\buniform\b/.exec(line)
    if (!word) return
    const m = UNIFORM_LINE.exec(line)
    if (!m) {
      fail(i + 1, word.index + 1, 'One value per line, alone on it: `uniform float density = 0.5;`.')
      return
    }
    const [, indent, precision, type, id, given] = m
    const col = indent.length + 1
    const kind = VALUE_TYPES[type]
    if (!kind) return fail(i + 1, col, `A value is a ${TYPE_LIST}, not a ${type} (${id}).`)
    if (id.startsWith('lucarne_')) return fail(i + 1, col, `Names starting with lucarne_ are the engine's: rename ${id}.`)
    if (values.some((v) => v.name === id) || inputs.includes(id)) return fail(i + 1, col, `${id} is declared twice.`)
    lines[i] = `${indent}uniform ${precision ? `${precision} ` : ''}${type} ${id};`
    if (type === 'sampler2D') {
      if (given !== undefined) fail(i + 1, col, `An input (sampler2D ${id}) has no default: it is given when drawing.`)
      inputs.push(id)
      return
    }
    let value = new Array(kind.size).fill(0)
    if (given !== undefined) {
      const read = defaultOf(type, given)
      if (typeof read === 'string') return fail(i + 1, line.indexOf('=') + 1, `${id}: ${read}`)
      value = read
    }
    // A vec3 or vec4 starts a vec4 of its own when it would not fit in what is left of one.
    if ((next % 4) + kind.size > 4) next = Math.ceil(next / 4) * 4
    if (next + kind.size > VALUE_FLOATS) return fail(i + 1, col, `The values take more than ${VALUE_FLOATS} numbers (a vec3 or vec4 takes a group of 4 of its own): ${id} is one too many.`)
    values.push({ name: id, type, at: next, value })
    next += kind.size
  })

  const all = bare.join('\n')
  const at = (re) => {
    const m = re.exec(all)
    if (!m) return null
    const before = all.slice(0, m.index).split('\n')
    return [before.length, before[before.length - 1].length + 1]
  }
  const version = at(/#\s*version\b/)
  if (version) fail(...version, 'A shader has no #version: the engine writes it before its prelude.')
  const main = at(/\bvoid\s+main\s*\(/)
  if (main) fail(...main, 'A shader has no main(): it is one function, `vec4 draw(vec2 at)`, which the engine calls for every pixel.')
  if (!DRAW.test(all)) fail(1, 1, 'A shader is one function, `vec4 draw(vec2 at)`, returning the color of the pixel at `at`: it is missing.')

  errors.sort((a, b) => a.line - b.line || a.col - b.col)
  return { source: lines.join('\n'), values, inputs, errors }
}

/** A default as numbers, or what is wrong with it. */
function defaultOf(type, text) {
  if (type === 'bool') return text === 'true' ? [1] : text === 'false' ? [0] : 'a bool is true or false.'
  if (type === 'int') return INTEGER.test(text) ? [Number(text)] : 'an int is a whole number (3, -1).'
  if (type === 'float') return NUMBER.test(text) ? [Number(text)] : 'a float is a number (0.5, 2.0).'
  const size = VALUE_TYPES[type].size
  const m = new RegExp(`^${type}\\s*\\((.*)\\)$`).exec(text)
  const parts = m ? m[1].split(',').map((p) => p.trim()) : []
  if (!m || !parts.every((p) => NUMBER.test(p)) || (parts.length !== 1 && parts.length !== size)) {
    return `a ${type} is written ${type}(${Array.from({ length: size }, (_, k) => `${k}.0`).join(', ')}), its numbers as they are.`
  }
  return parts.length === 1 ? new Array(size).fill(Number(parts[0])) : parts.map(Number)
}

/**
 * The mistakes of a game's shader that replaces one of the engine's (sprite, fill, text):
 * the engine feeds every value of the engine's file (a fill's color), so the game's keeps each,
 * with its type, or that value would be lost without a word. `own` and `base` are parsed.
 */
export function replacingErrors(name, own, base) {
  const errors = []
  for (const b of base.values) {
    const v = own.values.find((x) => x.name === b.name)
    if (!v) errors.push({ line: 1, col: 1, message: `shaders/${name}.glsl replaces the engine's ${name} shader, which is given ${b.name}: keep \`uniform ${b.type} ${b.name};\` (see lucarne/shaders/${name}.glsl).` })
    else if (v.type !== b.type) errors.push({ line: 1, col: 1, message: `shaders/${name}.glsl replaces the engine's ${name} shader, whose ${b.name} is a ${b.type}: declare it \`uniform ${b.type} ${b.name};\` (see lucarne/shaders/${name}.glsl).` })
  }
  for (const i of base.inputs) if (!own.inputs.includes(i)) errors.push({ line: 1, col: 1, message: `shaders/${name}.glsl replaces the engine's ${name} shader, which is given ${i}: keep \`uniform sampler2D ${i};\` (see lucarne/shaders/${name}.glsl).` })
  return errors
}

/** The text with its comments made spaces, every line and column where it was. */
function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => c.replace(/[^\n]/g, ' '))
}

/**
 * The `Shaders` type of a game's lucarne.d.ts: each shader by name, with its values and their
 * types in code. `shaders` is [name, parsed] for each, the engine's own and the game's.
 */
export function shadersType(shaders) {
  const entries = shaders.map(([name, s]) => {
    const fields = [...s.values.map((v) => `${v.name}: ${VALUE_TYPES[v.type].ts}`), ...s.inputs.map((id) => `${id}: Sprite`)]
    return `'${name}': ${braces(fields)}`
  })
  return `type Shaders = ${braces(entries)};`
}

function braces(fields) {
  return fields.length ? `{ ${fields.join('; ')} }` : '{}'
}
