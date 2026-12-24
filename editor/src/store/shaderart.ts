// A shader running, for its card in the store and its row in the search (⌘P): drawn over a picture with what the game draws
// with (runtime/gpu/), its values the file's defaults, in the game's palette. A shader with
// inputs (a pass's) reads that picture in each of them.
//
// Every picture is drawn by one WebGL2 context, then copied to its card: a browser keeps only a
// few contexts, and takes the oldest (the game's screen) from a page that makes more. It never
// goes through `loadGame`, whose art the World page draws with.

import { Bitmap } from '../bitmap'
import { hexToColor } from '../color'
import { h } from '../dialog'
import { toImageData } from '../png'
import { VERTEX_AT, assemble } from '../../../runtime/gpu/glsl'
import { compileErrors, link, paletteTexture, programError } from '../../../runtime/gpu/webgl'

/** Display pixels per game pixel: a shader may draw finer than the art. */
const SCALE = 4

export interface ShaderPicture {
  canvas: HTMLCanvasElement
  /** Draws it at `time`, in seconds of the game's clock. */
  draw(time: number): void
}

let shared: WebGL2RenderingContext | null = null
function context(): WebGL2RenderingContext | null {
  if (shared?.isContextLost()) shared = null
  shared ??= new OffscreenCanvas(1, 1).getContext('webgl2', { antialias: false })
  return shared
}

/** Lets go of every picture made: they stay as last drawn. */
export function releaseShaders() {
  shared?.getExtension('WEBGL_lose_context')?.loseContext()
  shared = null
}

/**
 * Shader `name` over `art`. Null when this browser cannot show it; throws, naming its file and
 * line, when it does not compile.
 */
export function shaderPicture(name: string, source: string, art: Bitmap, palette: { colors: readonly string[]; shadows: Readonly<Record<string, string>> }): ShaderPicture | null {
  const { fragment, values, inputs } = assemble(name, source)
  const gl = context()
  if (!gl) return null
  const program = link(gl, fragment)
  const error = programError(gl, program)
  if (gl.isContextLost()) return null
  if (error) {
    const [{ line, message }] = compileErrors(error, source.split('\n').length)
    throw new Error(`shaders/${name}.glsl:${line}: ${message}`)
  }
  const { width, height } = art
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const picture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, picture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, toImageData(art))
  const colors = paletteTexture(gl, palette)
  const numbers = new Float32Array(16)
  for (const v of values) numbers.set(v.value, v.at)
  const corners = gl.createBuffer()
  const at = (uniform: string) => gl.getUniformLocation(program, uniform)

  const canvas = h('canvas', { className: 'thumb', width: width * SCALE, height: height * SCALE, title: name })
  const size = 96 / Math.max(width, height)
  canvas.style.width = `${Math.round(width * size)}px`
  const ctx = canvas.getContext('2d')!

  return {
    canvas,
    draw(time) {
      if (gl.isContextLost()) return
      const surface = gl.canvas as OffscreenCanvas
      if (surface.width !== canvas.width) surface.width = canvas.width
      if (surface.height !== canvas.height) surface.height = canvas.height
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.useProgram(program)
      // Its corners, in game pixels: where they are drawn, and `at`, are the same. The rest of
      // a vertex is one value for them all.
      gl.bindBuffer(gl.ARRAY_BUFFER, corners)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, width, 0, 0, height, width, height]), gl.STATIC_DRAW)
      for (const a of [VERTEX_AT.pos, VERTEX_AT.at]) {
        gl.enableVertexAttribArray(a)
        gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
      }
      gl.vertexAttrib2f(VERTEX_AT.size, width, height)
      gl.vertexAttrib2f(VERTEX_AT.art, 0, 0)
      gl.vertexAttrib2f(VERTEX_AT.frame, width, height)
      for (let i = 0; i < 4; i++) gl.vertexAttrib4fv(VERTEX_AT.values + i, numbers.subarray(i * 4, i * 4 + 4))
      gl.uniform2f(at('lucarne_target'), width, height)
      gl.uniform1f(at('lucarne_flip'), -1)
      gl.uniform1f(at('time'), time)
      gl.uniform1i(at('lucarne_keep'), 0)
      gl.uniform1i(at('lucarne_page'), 0)
      gl.uniform1i(at('lucarne_palette'), 1)
      gl.uniform1i(at('lucarne_paletteSize'), colors.size)
      for (const input of inputs) {
        gl.uniform1i(at(`${input}.image`), 0)
        gl.uniform2f(at(`${input}.origin`), 0, 0)
        gl.uniform2f(at(`${input}.size`), width, height)
        gl.uniform1f(at(`${input}.density`), 1)
        gl.uniform1i(at(`${input}.premultiplied`), 1)
        gl.uniform1i(at(`${input}.mirrored`), 0)
      }
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, colors.texture)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, picture)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(surface, 0, 0)
    },
  }
}

/** What a shader is shown on when its item has no sprite: a ball, lit from the top left. */
export function ball(): Bitmap {
  const out = new Bitmap(24, 24)
  const tones = ['#f4f4f4', '#ef7d57', '#b13e53', '#5d275d'].map(hexToColor)
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 24; x++) {
      if (Math.hypot(x - 11.5, y - 11.5) > 11) continue
      const d = Math.hypot(x - 8, y - 7)
      out.set(x, y, tones[d < 2.5 ? 0 : d < 8.5 ? 1 : d < 13 ? 2 : 3])
    }
  }
  return out
}
