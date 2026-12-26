// A shader file made into what WebGL2 compiles: `#version 300 es`, the prelude
// (shaders/lucarne.glsl), its inputs' samplers (`readInputs`), the file as server/shaders.mjs reads it (its defaults stripped), then
// a `main` that calls its `draw(at)`.
//
// A shader's uniforms are its values. So that things drawn through the same shader with
// different values still go in one draw call, values are not GL uniforms: each is carried by
// the quad's vertices, in four vec4s (16 numbers, a vec3 or vec4 never across two), and `main`
// copies them into globals of the same names. A `sampler2D` stays a uniform, as an `Input`
// (see the prelude): its place and size, and its number `k`, its sampler being `lucarne_input<k>`.
//
// The shaders are the engine's (runtime/shaders/) and the game's (shaders/, given by
// `loadGame`). A game's file named like one of the engine's (sprite, fill, text) replaces it,
// and must keep every value the engine gives it (`replacingErrors`), so that an old copy fails
// rather than draws wrong (decisions/drawing.md).

/// <reference path="./raw.d.ts" />
import prelude from '../shaders/lucarne.glsl?raw'
import fill from '../shaders/fill.glsl?raw'
import sprite from '../shaders/sprite.glsl?raw'
import text from '../shaders/text.glsl?raw'
import { VALUE_FLOATS, VALUE_TYPES, parseShader, replacingErrors, type ShaderValue } from '../../server/shaders.mjs'
import { gameShaders } from '../paint'

export { VALUE_FLOATS }

/** The engine's own shaders, by name (runtime/shaders/). */
export const BASE_SHADERS: Readonly<Record<string, string>> = { sprite, fill, text }

/** A shader's value: its name, type, and where its numbers are among the quad's 16 (`at` the first). */
export type Value = ShaderValue

export interface Assembled {
  fragment: string
  values: Value[]
  /** Its sampler2D uniforms: the targets a pass gives it. */
  inputs: string[]
}

/** The source of shader `name`: the game's, else the engine's; undefined when there is none. */
export function shaderSource(name: string): string | undefined {
  return gameShaders().get(name) ?? BASE_SHADERS[name]
}

/** Every shader's name, the engine's and the game's. */
export function shaderNames(): string[] {
  return [...new Set([...Object.keys(BASE_SHADERS), ...gameShaders().keys()])]
}

/**
 * Assembles shader `name` from its file's source. Throws, naming its file and line, on a
 * mistake server/shaders.mjs finds (the editor finds them before Play: see `shaderErrors`).
 */
export function assemble(name: string, source: string): Assembled {
  const parsed = parseShader(name, source)
  const { source: body, values, inputs } = parsed
  const base = BASE_SHADERS[name]
  const errors = base !== undefined && source !== base ? [...parsed.errors, ...replacingErrors(name, parsed, parseShader(name, base))] : parsed.errors
  if (errors.length) throw new Error(`${name}.glsl:${errors[0].line}:${errors[0].col} ${errors[0].message}`)
  const withInputs = body.replace(/^([ \t]*)uniform[ \t]+(?:(?:lowp|mediump|highp)[ \t]+)?(\w+)[ \t]+(\w+)[ \t]*;[ \t]*$/gm, (_line, indent: string, type: string, id: string) => {
    if (type === 'sampler2D') return `${indent}uniform Input ${id};`
    return `${indent}${type} ${id};`
  })
  const copies = values.map((v) => {
    const n = VALUE_TYPES[v.type].size
    const parts = `lucarne_values[${v.at >> 2}].${'xyzw'.slice(v.at & 3, (v.at & 3) + n)}`
    if (v.type === 'int') return `  ${v.name} = int(${parts});`
    if (v.type === 'bool') return `  ${v.name} = ${parts} != 0.0;`
    return `  ${v.name} = ${parts};`
  })
  const fragment = `#version 300 es\n${prelude}\n${readInputs(inputs.length)}\n#line 1\n${withInputs}\nvoid main() {\n  size = lucarne_size;\n  paletteSize = lucarne_paletteSize;\n${copies.join('\n')}\n  lucarne_finish(draw(lucarne_at));\n}\n`
  return { fragment, values, inputs }
}

/**
 * The samplers of a shader's inputs, and the prelude's `lucarne_read`, which reads one by its
 * number. A sampler is never in a struct nor given to a function: Chrome on some Android phones
 * loses such a parameter, and the shader does not compile (decisions/drawing.md).
 */
function readInputs(count: number): string {
  const numbers = Array.from({ length: count }, (_, k) => k)
  const samplers = numbers.map((k) => `uniform sampler2D lucarne_input${k};\n`).join('')
  const reads = numbers.map((k) => `  ${k < count - 1 ? `if (image == ${k}) ` : ''}return texelFetch(lucarne_input${k}, at, 0);\n`).join('')
  return `${samplers}vec4 lucarne_read(int image, ivec2 at) {\n${reads || '  return vec4(0.0);\n'}}`
}

/** The one vertex shader: a quad's corners, in the target's pixels; y down on the screen and in targets alike. */
export const VERTEX = `#version 300 es
in vec2 a_pos;
in vec2 a_at;
in vec2 a_size;
in vec2 a_art;
in vec2 a_frame;
in vec4 a_v0;
in vec4 a_v1;
in vec4 a_v2;
in vec4 a_v3;
uniform vec2 lucarne_target;
uniform float lucarne_flip;
out vec2 lucarne_at;
flat out vec2 lucarne_size;
flat out vec2 lucarne_art;
flat out vec2 lucarne_frame;
flat out vec4 lucarne_values[4];
void main() {
  vec2 c = a_pos / lucarne_target * 2.0 - 1.0;
  gl_Position = vec4(c.x, c.y * lucarne_flip, 0.0, 1.0);
  lucarne_at = a_at;
  lucarne_size = a_size;
  lucarne_art = a_art;
  lucarne_frame = a_frame;
  lucarne_values[0] = a_v0;
  lucarne_values[1] = a_v1;
  lucarne_values[2] = a_v2;
  lucarne_values[3] = a_v3;
}
`

/** Where each of the vertex shader's inputs is, the same in every program (`values`: the first of its four). */
export const VERTEX_AT = { pos: 0, at: 1, size: 2, art: 3, frame: 4, values: 5 } as const

/** The numbers of a vertex: position 2, at 2, size 2, art 2, frame 2, values 16. */
export const VERTEX_FLOATS = 10 + VALUE_FLOATS
