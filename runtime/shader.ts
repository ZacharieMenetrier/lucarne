// A game's shaders as its code sees them: by name, each with its values (its uniforms) and
// their types in code. The files are shaders/<name>.glsl (see server/shaders.mjs); the engine
// has its own, readable in lucarne/shaders/ (sprite, fill, text).
//
// A shader goes wherever a color goes: `screen.rect`, `screen.text` and `screen.clear` take
// one instead of a color, `screen.sprite` and `screen.panel` one after what they draw. It is
// a value like a sprite, made by name and never changed: `with()` gives another.
//
//   screen.sprite(this.body.sprite, shader('flash').with({ since: this.hitAt }))
//
// Its values are checked where they are given, against the shader's file, so a mistake fails
// at the game's line. The painter reads them as the 16 numbers a quad carries (`packedValues`,
// see gpu/glsl.ts), its sprites as inputs (`spriteInputs`).

import { VALUE_TYPES, parseShader, type ShaderValue } from '../server/shaders.mjs'
import { colorOf } from './colors'
import { artGeneration } from './paint'
import { shaderNames, shaderSource } from './gpu/glsl'
import { Sprite } from './sprites'

/**
 * Every shader the game can draw with, by name, with its values: the engine's (sprite, fill,
 * text) and the game's own (shaders/<name>.glsl). In a game folder, lucarne.d.ts lists them
 * (see server/gametypes.mjs): a `float` or `int` is a number, a `bool` a boolean, a `vec2`
 * `{ x, y }`, a `vec3` or `vec4` a color ('#rrggbb'), a `sampler2D` a sprite.
 */
export type Shaders = Record<string, Record<string, unknown>>

/** @internal What a shader's file declares: its values (where each goes among a quad's numbers) and its inputs. */
interface Layout {
  values: ShaderValue[]
  inputs: string[]
  /** Its values' defaults, as a quad carries them. */
  defaults: Float32Array
}

let layouts = new Map<string, Layout>()
let layoutsOf = -1

/** @internal The values and inputs of shader `name`, read from its file once per game; undefined when there is none. */
export function layoutOf(name: string): Layout | undefined {
  if (layoutsOf !== artGeneration()) {
    layouts = new Map()
    layoutsOf = artGeneration()
  }
  let l = layouts.get(name)
  if (l) return l
  const source = shaderSource(name)
  if (source === undefined) return undefined
  const { values, inputs } = parseShader(name, source)
  const defaults = new Float32Array(16)
  for (const v of values) defaults.set(v.value, v.at)
  layouts.set(name, (l = { values, inputs, defaults }))
  return l
}

/**
 * A shader to draw with, by name, and its values: what `shader()` gives. It never changes:
 * `with()` gives another.
 */
export class Shader<N extends keyof Shaders = keyof Shaders> {
  /** Its name: shaders/<name>.glsl, or one of the engine's (sprite, fill, text). */
  readonly name: N
  /** @internal The values given, by name: the others are the file's defaults. */
  readonly values: Readonly<Record<string, unknown>>

  /** @internal */
  constructor(name: N, values: Readonly<Record<string, unknown>>) {
    this.name = name
    this.values = Object.freeze(values)
    Object.freeze(this)
  }

  /**
   * The same shader with these values, the others as they were: `shader('smoke').with({
   * density: 0.4 })`. A number for a `float` or `int` (a whole one), a boolean for a `bool`,
   * `{ x, y }` for a `vec2`, a color ('#rrggbb', '#rrggbbaa') for a `vec3` or `vec4`, a sprite
   * for a `sampler2D` (read in the shader with `picture(name, at)`).
   */
  with(values: Partial<Shaders[N]>): Shader<N> {
    const name = String(this.name)
    const layout = layoutOf(name)!
    const merged: Record<string, unknown> = { ...this.values }
    for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
      const where = `shader('${name}').with({ ${key}: … })`
      const v = layout.values.find((x) => x.name === key)
      if (v) checkValue(v.type, value, where)
      else if (layout.inputs.includes(key)) {
        if (!(value instanceof Sprite)) throw new Error(`${where}: ${key} is a sampler2D, an input: give it a sprite, sprite('cloud').`)
      } else {
        const names = [...layout.values.map((x) => x.name), ...layout.inputs]
        throw new Error(`${where}: shaders/${name}.glsl has no value named ${key} (it has: ${names.join(', ') || 'none'}). A value is a uniform of the shader.`)
      }
      merged[key] = value
    }
    return new Shader(this.name, merged)
  }
}

/**
 * The shader named `name` (shaders/<name>.glsl, or one of the engine's: sprite, fill, text),
 * its values the file's defaults: draw with it where a color goes, `screen.rect(0, 0, 8, 8,
 * shader('smoke'))`, or after a sprite, `screen.sprite(sprite('hero'), shader('flash'))`.
 * `with()` gives it other values.
 */
export function shader<N extends keyof Shaders>(name: N): Shader<N> {
  if (typeof name !== 'string' || !layoutOf(name)) throw new Error(`There is no shader "${String(name)}" (there are: ${shaderNames().join(', ')}). A shader is a file, shaders/<name>.glsl.`)
  return new Shader(name, {})
}

/** Throws unless `value` is what a value of GLSL type `type` takes in code. */
function checkValue(type: string, value: unknown, where: string) {
  const ok =
    type === 'float' ? typeof value === 'number' && Number.isFinite(value)
    : type === 'int' ? Number.isInteger(value)
    : type === 'bool' ? typeof value === 'boolean'
    : type === 'vec2' ? isVec2(value)
    : typeof value === 'string' && !!colorOf(value)
  if (ok) return
  const want: Record<string, string> = {
    float: 'a number',
    int: 'a whole number',
    bool: 'true or false',
    vec2: '{ x, y }, two numbers',
    vec3: 'a color, "#rrggbb"',
    vec4: 'a color, "#rrggbb" or "#rrggbbaa"',
  }
  throw new Error(`${where}: it is a ${type}, so ${want[type]}; not ${JSON.stringify(value) ?? String(value)}.`)
}

function isVec2(v: unknown): v is { x: number; y: number } {
  return typeof v === 'object' && v !== null && Number.isFinite((v as { x: unknown }).x) && Number.isFinite((v as { y: unknown }).y)
}

const packed = new WeakMap<Shader, Float32Array>()

/**
 * @internal A shader's values as a quad carries them: 16 numbers, each where its file puts it (`at`), the
 * defaults for those not given. Colors are straight, from 0 to 1.
 */
export function packedValues(s: Shader): Float32Array {
  let out = packed.get(s)
  if (out) return out
  const layout = layoutOf(String(s.name))
  out = layout ? new Float32Array(layout.defaults) : new Float32Array(16)
  for (const v of layout?.values ?? []) {
    if (!(v.name in s.values)) continue
    out.set(numbersOf(v.type, s.values[v.name]), v.at)
  }
  packed.set(s, out)
  return out
}

/** A value in code as the numbers of its GLSL type. */
function numbersOf(type: string, value: unknown): number[] {
  if (type === 'bool') return [value ? 1 : 0]
  if (type === 'vec2') return [(value as { x: number }).x, (value as { y: number }).y]
  if (type === 'vec3' || type === 'vec4') return colorOf(value as string)!.slice(0, VALUE_TYPES[type].size)
  return [value as number]
}

/** @internal The sprites a shader is given as inputs (its sampler2D values), by name; the ones not given are left out. */
export function spriteInputs(s: Shader): [string, Sprite][] {
  const out: [string, Sprite][] = []
  for (const name of layoutOf(String(s.name))?.inputs ?? []) {
    const v = s.values[name]
    if (v instanceof Sprite) out.push([name, v])
  }
  return out
}

/** @internal A shader from what a host sent: by name, its values checked; null when this machine has no such shader. */
export function shaderFrom(name: string, values: Record<string, unknown>): Shader | null {
  if (!layoutOf(name)) return null
  try {
    return new Shader(name, {}).with(values)
  } catch {
    return null
  }
}
