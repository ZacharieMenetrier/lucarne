// A painter for node, where there is no GPU: it records what a frame did to which surface
// (clears, quads, passes), and writes each quad's vertices as the WebGL2 painter does
// (`writeQuad`), so a test sees what render.ts drew and the bench measures the CPU side of
// painting.

import { VERTEX_FLOATS } from '../runtime/gpu/glsl'
import { quadValues, writeQuad } from '../runtime/gpu/webgl'
import { layoutOf, packedValues } from '../runtime/shader'
import type { Rgba } from '../runtime/colors'
import type { Blend, Keep, Painter, PassInput, Quad, Surface } from '../runtime/paint'

export type Op =
  | { op: 'clear'; into: string; color: Rgba }
  | { op: 'quads'; into: string; quads: Quad[]; blend: Blend; keep: Keep }
  | { op: 'pass'; into: string; shader: string; values: Float32Array; width: number; height: number; inputs: { name: string; from: string; density: number }[] }

export interface Recording extends Painter {
  /** What was done, surfaces named 'screen' or 'target 1', 'target 2'… in the order made. */
  ops: Op[]
  /** The vertices of the last quads drawn. */
  vertices: Float32Array
}

/** A screen of `width` × `height` pixels. With `keep` false, only vertices are written (the bench). */
export function recordingPainter(width: number, height: number, { keep = true } = {}): Recording {
  const screen: Surface = { width, height }
  const names = new Map<Surface, string>([[screen, 'screen']])
  let made = 0
  const name = (s: Surface) => names.get(s) ?? '?'
  const p: Recording = {
    ops: [],
    vertices: new Float32Array(VERTEX_FLOATS * 4 * 1024),
    screen,
    begin: () => true,
    target(w: number, h: number) {
      const s = { width: w, height: h }
      names.set(s, `target ${++made}`)
      return s
    },
    clear(into, color) {
      if (keep) p.ops.push({ op: 'clear', into: name(into), color })
    },
    quads(into, list, count, blend, k) {
      if (p.vertices.length < count * 4 * VERTEX_FLOATS) p.vertices = new Float32Array(count * 8 * VERTEX_FLOATS)
      for (let i = 0; i < count; i++) {
        const q = list[i]
        const layout = layoutOf(q.shader)
        if (!layout) throw new Error(`There is no shader "${q.shader}".`)
        writeQuad(p.vertices, i, q, q.sheet ? { x: 0, y: 0 } : null, quadValues(layout, q))
      }
      if (keep) p.ops.push({ op: 'quads', into: name(into), quads: list.slice(0, count).map((q) => ({ ...q })), blend, keep: k })
    },
    pass(into, shader, look, w, h, inputs: readonly PassInput[]) {
      const layout = layoutOf(shader)
      if (!layout) throw new Error(`There is no shader "${shader}".`)
      const values = Float32Array.from(look ? packedValues(look) : layout.defaults)
      if (keep) p.ops.push({ op: 'pass', into: name(into), shader, values, width: w, height: h, inputs: inputs.map((i) => ({ name: i.name, from: name(i.from), density: i.density })) })
    },
    read: (from) => new Uint8ClampedArray(from.width * from.height * 4) as Uint8ClampedArray<ArrayBuffer>,
    end() {},
  }
  return p
}
