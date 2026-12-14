// A shader file made into what WebGL2 compiles: `#version 300 es`, the prelude
// (shaders/lucarne.glsl), the file, then a `main` that calls its `draw(at)`.
//
// A shader's uniforms are its values. So that things drawn through the same shader with
// different values still go in one draw call, values are not GL uniforms: each is carried by
// the quad's vertices, in four vec4s (16 numbers, a vec3 or vec4 never across two), and `main`
// copies them into globals of the same names. A `sampler2D` stays a uniform, as an `Input`
// (see the prelude). `uniform <type> <name>;` is all that is read of a file here; defaults and
// a game's own shaders come later (decisions/drawing.md).

/// <reference path="./raw.d.ts" />
import prelude from '../shaders/lucarne.glsl?raw'
import fill from '../shaders/fill.glsl?raw'
import sprite from '../shaders/sprite.glsl?raw'
import text from '../shaders/text.glsl?raw'

/** The engine's own shaders, by name (runtime/shaders/). */
export const BASE_SHADERS: Readonly<Record<string, string>> = { sprite, fill, text }

/** A value's type, and how many numbers it takes. */
const SIZES: Record<string, number> = { float: 1, int: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4 }

/** A shader's value: its name, type, and where its numbers are among the quad's 16 (`at` the first). */
export interface Value {
  name: string
  type: string
  at: number
}

export interface Assembled {
  fragment: string
  values: Value[]
  /** Its sampler2D uniforms: the targets a pass gives it. */
  inputs: string[]
}

/** How many numbers a quad carries for its shader's values. */
export const VALUE_FLOATS = 16

const UNIFORM = /^[ \t]*uniform[ \t]+(?:(?:lowp|mediump|highp)[ \t]+)?(\w+)[ \t]+(\w+)[ \t]*;[ \t]*$/gm

/** Assembles shader `name` from its file's source. Throws, naming it, on a value it cannot carry. */
export function assemble(name: string, source: string): Assembled {
  const values: Value[] = []
  const inputs: string[] = []
  let next = 0
  const body = source.replace(UNIFORM, (_line, type: string, id: string) => {
    if (type === 'sampler2D') {
      inputs.push(id)
      return `uniform Input ${id};`
    }
    const n = SIZES[type]
    if (!n) throw new Error(`shaders/${name}.glsl: a value is a float, int, bool, vec2, vec3, vec4 or sampler2D, not ${type} (uniform ${type} ${id}).`)
    // A vec3 or vec4 starts a vec4 of its own when it would not fit in what is left of one.
    if ((next % 4) + n > 4) next = Math.ceil(next / 4) * 4
    if (next + n > VALUE_FLOATS) throw new Error(`shaders/${name}.glsl: its values take more than ${VALUE_FLOATS} numbers.`)
    values.push({ name: id, type, at: next })
    next += n
    return `${type} ${id};`
  })
  const copies = values.map((v) => {
    const n = SIZES[v.type]
    const parts = `lucarne_values[${v.at >> 2}].${'xyzw'.slice(v.at & 3, (v.at & 3) + n)}`
    if (v.type === 'int') return `  ${v.name} = int(${parts});`
    if (v.type === 'bool') return `  ${v.name} = ${parts} != 0.0;`
    return `  ${v.name} = ${parts};`
  })
  const fragment = `#version 300 es\n${prelude}\n#line 1\n${body}\nvoid main() {\n  size = lucarne_size;\n${copies.join('\n')}\n  lucarne_finish(draw(lucarne_at));\n}\n`
  return { fragment, values, inputs }
}

/** The one vertex shader: a quad's corners, in the target's pixels; y down on the screen and in targets alike. */
export const VERTEX = `#version 300 es
in vec2 a_pos;
in vec2 a_at;
in vec2 a_size;
in vec2 a_art;
in vec4 a_v0;
in vec4 a_v1;
in vec4 a_v2;
in vec4 a_v3;
uniform vec2 lucarne_target;
uniform float lucarne_flip;
out vec2 lucarne_at;
flat out vec2 lucarne_size;
flat out vec2 lucarne_art;
flat out vec4 lucarne_values[4];
void main() {
  vec2 c = a_pos / lucarne_target * 2.0 - 1.0;
  gl_Position = vec4(c.x, c.y * lucarne_flip, 0.0, 1.0);
  lucarne_at = a_at;
  lucarne_size = a_size;
  lucarne_art = a_art;
  lucarne_values[0] = a_v0;
  lucarne_values[1] = a_v1;
  lucarne_values[2] = a_v2;
  lucarne_values[3] = a_v3;
}
`

/** The numbers of a vertex: position 2, at 2, size 2, art 2, values 16. */
export const VERTEX_FLOATS = 8 + VALUE_FLOATS
