// The WebGL2 painter: the game's screen. It puts quads (see paint.ts) on the canvas and on the
// frame's targets, each through its shader (glsl.ts), the art from the atlas (atlas.ts).
//
// What makes it draw exactly what a 2D canvas draws, pixel for pixel:
// - quads arrive in whole target pixels (or halves, for a turned sprite's middle), rounded by
//   paint.ts, and the GPU adds no rounding of its own;
// - the art is read with `texelFetch` at `floor(at)`, `at` interpolated across the quad: no
//   normalized coordinates, no sampler, no filtering;
// - sheets are canvases, which keep their pixels premultiplied: they are uploaded premultiplied
//   (UNPACK_PREMULTIPLY_ALPHA_WEBGL true, so the browser copies them as kept, and no color
//   space conversion). `picture()` makes them straight for the shader, which returns straight
//   alpha; the prelude premultiplies again, and blending is ONE, ONE_MINUS_SRC_ALPHA into a
//   premultiplied canvas. Uploaded straight, a see-through pixel went through one more
//   rounding than the 2D canvas's, and landed one step off over a color;
// - reading back unpremultiplies with round(c * 255 / a): what is kept is the 2D canvas's to
//   the bit, but where the result is itself see-through, a 2D canvas's `getImageData` may
//   round it one step otherwise.
//
// Batching: the quads of one `draw` are written into one vertex buffer, uploaded once, and drawn
// with one call per run of the same shader and atlas page (a fill needs no page, and never
// breaks a run). A shader's values ride on the vertices, so different values never break a run;
// sprites given as inputs are uniforms, so a shader that reads one breaks it for each call.
//
// Programs are compiled the first time a shader is drawn with, the engine's or the game's (see
// glsl.ts); the palette goes to every shader as a texture of its own (`paletteTexture`). Both
// belong to the game loaded, and go with its art. `shaderErrors` compiles a game's shaders
// before it plays, so that a mistake blocks Play, with its file and line, as a type error does.
//
// The context may be lost (the GPU reset, too many contexts): painting then does nothing, and
// the game goes on. When it comes back, everything made on the GPU is made again as it is
// needed (programs, buffers, the atlas from the sheets themselves). Without WebGL2 the game
// says so: there is no 2D fallback (decisions/drawing.md).

import { colorOf, type Rgba } from '../colors'
import { MIRRORED } from '../maps'
import { oklab } from '../palette'
import { packedValues, spriteInputs, type Shader } from '../shader'
import { artGeneration, gamePalette, type Blend, type Keep, type PassInput, type Painter, type Quad, type Surface } from '../paint'
import { Atlas } from './atlas'
import { VERTEX, VERTEX_FLOATS, assemble, shaderNames, shaderSource, type Value } from './glsl'
import type { ShaderData } from '../paint'

type GL = WebGL2RenderingContext

interface Program {
  program: WebGLProgram
  values: Value[]
  /** Its values' defaults, as a quad carries them. */
  defaults: Float32Array
  inputs: string[]
  uniforms: Map<string, WebGLUniformLocation | null>
}

/** A texture of the frame, and the framebuffer that draws into it. */
interface TargetTexture extends Surface {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
  used: boolean
}

/** A page of the atlas as it is on the GPU, or a sheet's own texture. */
interface Texture {
  texture: WebGLTexture
  size: number
  /** The sheets on it, and where. */
  sheets: { sheet: CanvasImageSource; x: number; y: number }[]
}

/** Where a sheet is: its texture, and its top left there. */
interface Slot {
  texture: Texture
  x: number
  y: number
}

/** Everything made on the GPU: thrown away whole when the context is lost, or the art changes. */
interface GpuState {
  programs: Map<string, Program>
  buffer: WebGLBuffer
  indices: WebGLBuffer
  indexCount: number
  vao: WebGLVertexArrayObject
  atlas: Atlas
  pages: Texture[]
  slots: Map<CanvasImageSource, Slot>
  targets: TargetTexture[]
  /** The game's palette, for the prelude's palette blocks (see `paletteTexture`). */
  palette: { texture: WebGLTexture; size: number } | null
  /** The art the atlas holds (paint.ts's `artGeneration`). */
  art: number
}

const COS = [1, 0, -1, 0]
const SIN = [0, 1, 0, -1]

const BLENDS: Record<Blend, (gl: GL) => void> = {
  normal: (gl) => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA),
  add: (gl) => gl.blendFunc(gl.ONE, gl.ONE),
  multiply: (gl) => gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA),
}
const KEEPS: Record<Keep, number> = { all: 0, opaque: 1, 'see-through': 2 }

const painters = new WeakMap<HTMLCanvasElement, Painter>()

/** The painter of a canvas (one per canvas, kept: a canvas has one WebGL2 context). */
export function webglPainter(canvas: HTMLCanvasElement): Painter {
  let p = painters.get(canvas)
  if (!p) painters.set(canvas, (p = makePainter(canvas)))
  return p
}

function makePainter(canvas: HTMLCanvasElement): Painter {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false })
  if (!gl) throw new Error('This browser cannot show the game: it has no WebGL2. Try an up-to-date Chrome, Firefox, Safari or Edge, with graphics acceleration on.')
  let state: GpuState | null = null
  canvas.addEventListener('webglcontextlost', (e) => {
    // Without this, the context never comes back.
    e.preventDefault()
    state = null
  })
  canvas.addEventListener('webglcontextrestored', () => {
    state = null
  })

  const screen: Surface = {
    get width() {
      return canvas.width
    },
    get height() {
      return canvas.height
    },
  }
  let time = 0
  let vertices = new Float32Array(VERTEX_FLOATS * 4 * 256)

  const gpu = (): GpuState => {
    if (state && state.art === artGeneration()) return state
    if (state) dropArt(gl, state)
    state ??= makeState(gl)
    state.art = artGeneration()
    state.palette = paletteTexture(gl, gamePalette())
    return state
  }

  /** Binds a surface to draw into, the viewport and the y direction with it. */
  const bind = (into: Surface): { width: number; height: number; flip: number } => {
    if (into === screen) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, canvas.width, canvas.height)
      return { width: canvas.width, height: canvas.height, flip: -1 }
    }
    const t = into as TargetTexture
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.framebuffer)
    gl.viewport(0, 0, t.width, t.height)
    return { width: t.width, height: t.height, flip: 1 }
  }

  const use = (s: GpuState, name: string, at: { width: number; height: number; flip: number }, keep: Keep): Program => {
    const p = programOf(gl, s, name)
    gl.useProgram(p.program)
    gl.uniform2f(uniform(gl, p, 'lucarne_target'), at.width, at.height)
    gl.uniform1f(uniform(gl, p, 'lucarne_flip'), at.flip)
    gl.uniform1f(uniform(gl, p, 'time'), time)
    gl.uniform1i(uniform(gl, p, 'lucarne_keep'), KEEPS[keep])
    gl.uniform1i(uniform(gl, p, 'lucarne_page'), 0)
    gl.uniform1i(uniform(gl, p, 'lucarne_palette'), 1)
    gl.uniform1i(uniform(gl, p, 'lucarne_paletteSize'), s.palette!.size)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, s.palette!.texture)
    gl.activeTexture(gl.TEXTURE0)
    return p
  }

  return {
    screen,
    begin(t: number) {
      if (gl.isContextLost()) return false
      time = t
      gpu()
      return true
    },
    target(width: number, height: number) {
      const s = gpu()
      let t = s.targets.find((x) => !x.used && x.width === width && x.height === height)
      if (!t) {
        const texture = gl.createTexture()!
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
        const framebuffer = gl.createFramebuffer()!
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
        t = { width, height, texture, framebuffer, used: false }
        s.targets.push(t)
      }
      t.used = true
      bind(t)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return t
    },
    clear(into: Surface, [r, g, b, a]: Rgba) {
      bind(into)
      gl.clearColor(r * a, g * a, b * a, a)
      gl.clear(gl.COLOR_BUFFER_BIT)
    },
    quads(into: Surface, list: readonly Quad[], count: number, blend: Blend, keep: Keep) {
      if (!count) return
      const s = gpu()
      const at = bind(into)
      if (vertices.length < count * 4 * VERTEX_FLOATS) vertices = new Float32Array(nextPowerOfTwo(count) * 4 * VERTEX_FLOATS)
      // Each quad's texture, and its shader's values, as its vertices are written; the sprites
      // its shader reads placed on the atlas before anything is drawn.
      const textures: (Texture | null)[] = new Array(count)
      for (let i = 0; i < count; i++) {
        const q = list[i]
        const slot = q.sheet ? slotOf(gl, s, q.sheet) : null
        textures[i] = slot?.texture ?? null
        const p = programOf(gl, s, q.shader)
        writeQuad(vertices, i, q, slot, quadValues(p, q))
        if (q.look && p.inputs.length) for (const [, sprite] of spriteInputs(q.look)) slotOf(gl, s, sprite.art.sheet)
      }
      upload(gl, s, vertices, count)
      gl.enable(gl.BLEND)
      BLENDS[blend](gl)
      let start = 0
      while (start < count) {
        const shader = list[start].shader
        const look = list[start].look
        const p = use(s, shader, at, keep)
        let texture = textures[start]
        let end = start + 1
        for (; end < count && list[end].shader === shader; end++) {
          // Inputs are uniforms: another call's sprites are another run.
          if (p.inputs.length && list[end].look !== look) break
          const t = textures[end]
          if (!t) continue
          if (!texture) texture = t
          else if (t !== texture) break
        }
        if (p.inputs.length) bindSprites(gl, s, p, look)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texture?.texture ?? null)
        gl.drawElements(gl.TRIANGLES, (end - start) * 6, gl.UNSIGNED_INT, start * 6 * 4)
        start = end
      }
    },
    pass(into: Surface, shader: string, look: Shader | null, width: number, height: number, inputs: readonly PassInput[]) {
      const s = gpu()
      if (inputs.some((i) => i.from === into)) throw new Error(`pass('${shader}'): a pass cannot read the target it draws into. Draw into another target.`)
      const at = bind(into)
      const p = programOf(gl, s, shader)
      for (const i of inputs) if (!p.inputs.includes(i.name)) throw new Error(`pass('${shader}'): its shader reads no "${i.name}" (it reads: ${p.inputs.join(', ') || 'nothing'}).`)
      for (const name of p.inputs) if (!inputs.some((i) => i.name === name)) throw new Error(`pass('${shader}'): its shader reads "${name}": give it, pass('${shader}', { ${name}: aTarget }).`)
      const q: Quad = { shader, look, sheet: null, sx: 0, sy: 0, sw: width, sh: height, w: width, h: height, dx: 0, dy: 0, dw: at.width, dh: at.height, turn: 0, color: '' }
      writeQuad(vertices, 0, q, null, quadValues(p, q))
      upload(gl, s, vertices, 1)
      gl.enable(gl.BLEND)
      BLENDS.normal(gl)
      use(s, shader, at, 'all')
      inputs.forEach((i, k) => {
        // Unit 0 is the art, 1 the palette.
        gl.activeTexture(gl.TEXTURE2 + k)
        gl.bindTexture(gl.TEXTURE_2D, (i.from as TargetTexture).texture)
        gl.uniform1i(uniform(gl, p, `${i.name}.image`), 2 + k)
        gl.uniform2f(uniform(gl, p, `${i.name}.origin`), 0, 0)
        gl.uniform2f(uniform(gl, p, `${i.name}.size`), i.width, i.height)
        gl.uniform1f(uniform(gl, p, `${i.name}.density`), i.density)
        gl.uniform1i(uniform(gl, p, `${i.name}.premultiplied`), 1)
        gl.uniform1i(uniform(gl, p, `${i.name}.mirrored`), 0)
      })
      // A pass has no art: unit 0 may still hold a target just made, perhaps this one, which
      // WebGL refuses to read while drawing into it (the pass would draw nothing).
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0)
    },
    read(from: Surface) {
      const at = bind(from)
      const raw = new Uint8Array(at.width * at.height * 4)
      gl.readPixels(0, 0, at.width, at.height, gl.RGBA, gl.UNSIGNED_BYTE, raw)
      const out = new Uint8ClampedArray(raw.length)
      const row = at.width * 4
      for (let y = 0; y < at.height; y++) {
        // The screen's rows are stored from the bottom; a target's from the top (see `bind`).
        const src = (at.flip < 0 ? at.height - 1 - y : y) * row
        for (let x = 0; x < row; x += 4) {
          const a = raw[src + x + 3]
          const o = y * row + x
          out[o + 3] = a
          if (a === 0) continue
          out[o] = Math.round((raw[src + x] * 255) / a)
          out[o + 1] = Math.round((raw[src + x + 1] * 255) / a)
          out[o + 2] = Math.round((raw[src + x + 2] * 255) / a)
        }
      }
      return out
    },
    end() {
      if (state) for (const t of state.targets) t.used = false
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    },
  }
}

function makeState(gl: GL): GpuState {
  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const buffer = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  const stride = VERTEX_FLOATS * 4
  // The attributes' places are fixed (bindAttribLocation in `programOf`): every program reads the same buffer.
  const sizes = [2, 2, 2, 2, 2, 4, 4, 4, 4]
  let offset = 0
  sizes.forEach((n, i) => {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, offset)
    offset += n * 4
  })
  const indices = gl.createBuffer()!
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  return { programs: new Map(), buffer, indices, indexCount: 0, vao, atlas: new Atlas(), pages: [], slots: new Map(), targets: [], palette: null, art: 0 }
}

/** Lets the art of an older game go: its pages, where its sheets were, its shaders and its palette. */
function dropArt(gl: GL, s: GpuState) {
  for (const p of s.programs.values()) gl.deleteProgram(p.program)
  s.programs = new Map()
  if (s.palette) gl.deleteTexture(s.palette.texture)
  s.palette = null
  for (const p of s.pages) gl.deleteTexture(p.texture)
  for (const slot of s.slots.values()) if (!s.pages.includes(slot.texture)) gl.deleteTexture(slot.texture.texture)
  s.pages = []
  s.slots = new Map()
  s.atlas = new Atlas()
}

/** Each at its place in VERTEX_AT (glsl.ts). */
const ATTRIBUTES = ['a_pos', 'a_at', 'a_size', 'a_art', 'a_frame', 'a_v0', 'a_v1', 'a_v2', 'a_v3']

/** The program of a shader, compiled the first time it is drawn with. */
function programOf(gl: GL, s: GpuState, name: string): Program {
  const known = s.programs.get(name)
  if (known) return known
  const source = shaderSource(name)
  if (source === undefined) throw new Error(`There is no shader "${name}" (there are: ${shaderNames().join(', ')}).`)
  const { fragment, values, inputs } = assemble(name, source)
  const program = link(gl, fragment)
  const error = programError(gl, program)
  if (error && !gl.isContextLost()) throw new Error(`shaders/${name}.glsl does not compile:\n${compileErrors(error).map((e) => `shaders/${name}.glsl:${e.line}:${e.col} ${e.message}`).join('\n')}`)
  const defaults = new Float32Array(16)
  for (const v of values) defaults.set(v.value, v.at)
  const p = { program, values, defaults, inputs, uniforms: new Map() }
  s.programs.set(name, p)
  return p
}

/** A quad's values for its program: its shader's, or the defaults with a base fill's or text's color. */
const withColor = new Float32Array(16)
export function quadValues(p: { values: readonly Value[]; defaults: Float32Array }, q: Quad): Float32Array {
  if (q.look) return packedValues(q.look)
  const at = q.color ? (p.values.find((v) => v.name === 'color')?.at ?? -1) : -1
  if (at < 0) return p.defaults
  withColor.set(p.defaults)
  withColor.set(colorOf(q.color)!, at)
  return withColor
}

/**
 * Binds the sprites a run's shader is given as inputs (units 2 and up: 0 is the art, 1 the
 * palette), each its frame on the atlas; an input not given reads as nothing.
 */
function bindSprites(gl: GL, s: GpuState, p: Program, look: Quad['look']) {
  const given = look ? spriteInputs(look) : []
  p.inputs.forEach((name, k) => {
    const sprite = given.find(([n]) => n === name)?.[1]
    const slot = sprite ? slotOf(gl, s, sprite.art.sheet) : null
    gl.activeTexture(gl.TEXTURE2 + k)
    gl.bindTexture(gl.TEXTURE_2D, slot?.texture.texture ?? null)
    gl.uniform1i(uniform(gl, p, `${name}.image`), 2 + k)
    gl.uniform2f(uniform(gl, p, `${name}.origin`), (slot?.x ?? 0) + (sprite ? sprite.frame * sprite.width : 0), slot?.y ?? 0)
    gl.uniform2f(uniform(gl, p, `${name}.size`), sprite?.width ?? 0, sprite?.height ?? 0)
    gl.uniform1f(uniform(gl, p, `${name}.density`), 1)
    gl.uniform1i(uniform(gl, p, `${name}.premultiplied`), 1)
    gl.uniform1i(uniform(gl, p, `${name}.mirrored`), sprite?.flipX ? 1 : 0)
  })
}

/** A program of the engine's vertex shader and a fragment shader, compiled and linked: see `programError`. */
export function link(gl: GL, fragment: string): WebGLProgram {
  const program = gl.createProgram()!
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  ATTRIBUTES.forEach((a, i) => gl.bindAttribLocation(program, i, a))
  gl.linkProgram(program)
  return program
}

/** What the compiler said of a program that does not work (its fragment shader's log, else the link's), or null. */
export function programError(gl: GL, program: WebGLProgram): string | null {
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  for (const shader of gl.getAttachedShaders(program) ?? []) {
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return gl.getShaderInfoLog(shader) || 'it does not compile.'
  }
  return gl.getProgramInfoLog(program) || 'it does not link.'
}

/**
 * A compiler's log as errors in the shader's file: `ERROR: 0:12: 'x' : undeclared identifier`
 * is line 12 of the file (glsl.ts puts `#line 1` before it). A line past the file's end is in
 * the `main` the engine adds: said at the file's last line.
 */
export function compileErrors(log: string, lines = Infinity): { line: number; col: number; message: string }[] {
  const out: { line: number; col: number; message: string }[] = []
  for (const row of log.split('\n')) {
    const m = /^\s*ERROR:\s*\d+:(\d+):\s*(.*)$/.exec(row)
    if (m) out.push({ line: Math.max(1, Math.min(Number(m[1]), lines)), col: 1, message: m[2].trim() })
  }
  if (!out.length && log.trim()) out.push({ line: 1, col: 1, message: log.trim() })
  return out
}

/**
 * The mistakes in a game's shaders, as a compiler finds them: each `{ file, line, col,
 * message }`, none when they all compile (what server/shaders.mjs finds first, then WebGL2's
 * own). Compiled once, in a context of their own, let go after. Without WebGL2 there is
 * nothing to find: the game says so when it starts.
 */
export function shaderErrors(shaders: readonly ShaderData[]): { file: string; line: number; col: number; message: string }[] {
  const errors: { file: string; line: number; col: number; message: string }[] = []
  let gl: GL | null = null
  try {
    gl = new OffscreenCanvas(1, 1).getContext('webgl2')
  } catch {}
  for (const { name, source } of shaders) {
    const file = `shaders/${name}.glsl`
    let fragment: string
    try {
      fragment = assemble(name, source).fragment
    } catch (err) {
      const m = /^shaders\/[^:]+:(\d+):(\d+) ([\s\S]*)$/.exec((err as Error).message)
      errors.push({ file, line: m ? Number(m[1]) : 1, col: m ? Number(m[2]) : 1, message: m ? m[3] : (err as Error).message })
      continue
    }
    if (!gl) continue
    const program = link(gl, fragment)
    const error = programError(gl, program)
    for (const s of gl.getAttachedShaders(program) ?? []) gl.deleteShader(s)
    gl.deleteProgram(program)
    if (error) errors.push(...compileErrors(error, source.split('\n').length).map((e) => ({ file, ...e })))
  }
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return errors
}

/**
 * A palette as a texture of floats, a column per color: the color (row 0), the color
 * in Oklab and its opacity (row 1, what `nearest` measures), its shadow (row 2).
 */
export function paletteTexture(gl: GL, { colors, shadows }: ReturnType<typeof gamePalette>): { texture: WebGLTexture; size: number } {
  const width = Math.max(1, colors.length)
  const data = new Float32Array(width * 3 * 4)
  colors.forEach((c, i) => {
    const [r, g, b, a] = colorOf(c)!
    const [l, la, lb] = oklab(parseInt(c.slice(1, 7), 16))
    data.set([r, g, b, a], i * 4)
    data.set([l, la, lb, a], (width + i) * 4)
    data.set(colorOf(shadows[c] ?? c)!, (2 * width + i) * 4)
  })
  const texture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  // Numbers as they are: the art's premultiplying is for pictures.
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, 3, 0, gl.RGBA, gl.FLOAT, data)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  return { texture, size: colors.length }
}

function uniform(gl: GL, p: Program, name: string) {
  let u = p.uniforms.get(name)
  if (u === undefined) p.uniforms.set(name, (u = gl.getUniformLocation(p.program, name)))
  return u
}

/** Where a sheet is on the GPU: placed and uploaded the first time it is drawn. */
function slotOf(gl: GL, s: GpuState, sheet: CanvasImageSource): Slot {
  const known = s.slots.get(sheet)
  if (known) return known
  const { width, height } = sheet as { width: number; height: number }
  const place = s.atlas.place(width, height)
  let slot: Slot
  if (!place) {
    // Larger than a page: a texture of its own.
    const texture: Texture = { texture: makeTexture(gl, Math.max(width, height)), size: Math.max(width, height), sheets: [{ sheet, x: 0, y: 0 }] }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sheet as TexImageSource)
    slot = { texture, x: 0, y: 0 }
  } else {
    let page = s.pages[place.page]
    const size = s.atlas.pages[place.page].size
    if (!page) page = s.pages[place.page] = { texture: makeTexture(gl, size), size, sheets: [] }
    else if (page.size !== size) {
      // The page grew: a larger texture, every sheet on it again.
      gl.deleteTexture(page.texture)
      page.texture = makeTexture(gl, size)
      page.size = size
      for (const o of page.sheets) gl.texSubImage2D(gl.TEXTURE_2D, 0, o.x, o.y, gl.RGBA, gl.UNSIGNED_BYTE, o.sheet as TexImageSource)
    } else gl.bindTexture(gl.TEXTURE_2D, page.texture)
    page.sheets.push({ sheet, x: place.x, y: place.y })
    gl.texSubImage2D(gl.TEXTURE_2D, 0, place.x, place.y, gl.RGBA, gl.UNSIGNED_BYTE, sheet as TexImageSource)
    slot = { texture: page, x: place.x, y: place.y }
  }
  s.slots.set(sheet, slot)
  return slot
}

function makeTexture(gl: GL, size: number): WebGLTexture {
  const texture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size)
  // texelFetch reads no filter, but a texture without mipmaps must not ask for them.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  return texture
}

/**
 * Writes a quad's four corners: its source corners (0, 0), (sw, 0), (0, sh), (sw, sh) in `at`,
 * placed where they land once turned (as a canvas's transform turns a picture around the
 * middle of where it goes).
 */
export function writeQuad(out: Float32Array, i: number, q: Quad, slot: { x: number; y: number } | null, values: Float32Array) {
  const q4 = q.turn & 3
  const m = q.turn & MIRRORED ? -1 : 1
  const a = m * COS[q4]
  const b = m * SIN[q4]
  const c = -SIN[q4]
  const d = COS[q4]
  const cx = q.dx + q.dw / 2
  const cy = q.dy + q.dh / 2
  const artX = slot ? slot.x + q.sx : 0
  const artY = slot ? slot.y + q.sy : 0
  // Without art, a frame of nothing: `picture()` reads transparent.
  const fw = slot ? q.sw : 0
  const fh = slot ? q.sh : 0
  let o = i * 4 * VERTEX_FLOATS
  for (let k = 0; k < 4; k++) {
    const u = k & 1 ? q.w : 0
    const v = k & 2 ? q.h : 0
    const lx = k & 1 ? q.dw / 2 : -q.dw / 2
    const ly = k & 2 ? q.dh / 2 : -q.dh / 2
    out[o] = a * lx + c * ly + cx
    out[o + 1] = b * lx + d * ly + cy
    out[o + 2] = u
    out[o + 3] = v
    out[o + 4] = q.w
    out[o + 5] = q.h
    out[o + 6] = artX
    out[o + 7] = artY
    out[o + 8] = fw
    out[o + 9] = fh
    out.set(values, o + 10)
    o += VERTEX_FLOATS
  }
}

/** Uploads the vertices of `count` quads, with enough indices for them. */
function upload(gl: GL, s: GpuState, vertices: Float32Array, count: number) {
  gl.bindVertexArray(s.vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, s.buffer)
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW, 0, count * 4 * VERTEX_FLOATS)
  if (s.indexCount < count) {
    const n = nextPowerOfTwo(count)
    const idx = new Uint32Array(n * 6)
    for (let i = 0; i < n; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.indices)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)
    s.indexCount = n
  }
}

function nextPowerOfTwo(n: number) {
  let p = 1
  while (p < n) p *= 2
  return p
}
