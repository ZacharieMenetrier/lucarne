// A shader file read (server/shaders.mjs): its values, their defaults and types, the file as
// WebGL2 compiles it, and the mistakes it can have, with their lines.

import { describe, expect, it } from 'vitest'
import { parseShader, shadersType } from '../server/shaders.mjs'

const DRAW = 'vec4 draw(vec2 at) { return vec4(1.0); }'

describe('a shader file', () => {
  it('gives its values with their defaults, packed in four vec4s, and strips the defaults, every line where it was', () => {
    const text = `// Smoke.
uniform float density = 0.5;
  uniform highp vec4 tint = vec4(1.0, 0.5, 0.0, 1.0); // its color
uniform vec2 wind = vec2(-1.5);
uniform int puffs = 3;
uniform bool on = true;
uniform vec3 under;
uniform sampler2D mask;
${DRAW}
`
    const s = parseShader('smoke', text)
    expect(s.errors).toEqual([])
    expect(s.values).toEqual([
      { name: 'density', type: 'float', at: 0, value: [0.5] },
      { name: 'tint', type: 'vec4', at: 4, value: [1, 0.5, 0, 1] },
      { name: 'wind', type: 'vec2', at: 8, value: [-1.5, -1.5] },
      { name: 'puffs', type: 'int', at: 10, value: [3] },
      { name: 'on', type: 'bool', at: 11, value: [1] },
      { name: 'under', type: 'vec3', at: 12, value: [0, 0, 0] },
    ])
    expect(s.inputs).toEqual(['mask'])
    const lines = s.source.split('\n')
    expect(lines.length).toBe(text.split('\n').length)
    expect(lines[1]).toBe('uniform float density;')
    expect(lines[2]).toBe('  uniform highp vec4 tint;')
    expect(lines[8]).toBe(DRAW)
  })

  it('says each mistake at its line and column, as tsc does', () => {
    const errors = (text, name = 't') => parseShader(name, text).errors.map((e) => `${e.line}:${e.col} ${e.message}`)
    expect(errors(`uniform mat3 m;\n${DRAW}`)).toEqual([expect.stringMatching(/^1:1 A value is a float, int, bool, vec2, vec3, vec4 or sampler2D, not a mat3/)])
    expect(errors(`uniform float a; uniform float b;\n${DRAW}`)).toEqual([expect.stringMatching(/^1:1 One value per line/)])
    expect(errors(`uniform float a = half;\nuniform vec3 c = vec3(1.0, 2.0);\nuniform bool b = 1;\nuniform int n = 0.5;\n${DRAW}`)).toEqual([
      expect.stringMatching(/^1:17 a: a float is a number/),
      expect.stringMatching(/^2:16 c: a vec3 is written vec3\(0.0, 1.0, 2.0\)/),
      expect.stringMatching(/^3:16 b: a bool is true or false/),
      expect.stringMatching(/^4:15 n: an int is a whole number/),
    ])
    expect(errors(`uniform sampler2D s = 1.0;\nuniform float lucarne_x;\nuniform float d;\nuniform int d;\n${DRAW}`)).toEqual([
      expect.stringMatching(/^1:1 An input \(sampler2D s\) has no default/),
      expect.stringMatching(/^2:1 Names starting with lucarne_ are the engine's/),
      expect.stringMatching(/^4:1 d is declared twice/),
    ])
    expect(errors('uniform vec4 a;\nuniform vec4 b;\nuniform vec4 c;\nuniform vec4 d;\nuniform float e;\n' + DRAW)).toEqual([expect.stringMatching(/^5:1 The values take more than 16 numbers/)])
    expect(errors('vec3 draw(vec2 at) { return vec3(1.0); }')).toEqual([expect.stringMatching(/^1:1 A shader is one function, `vec4 draw\(vec2 at\)`/)])
    expect(errors(`#version 300 es\n${DRAW}\nvoid main() {}`)).toEqual([expect.stringMatching(/^1:1 A shader has no #version/), expect.stringMatching(/^3:1 A shader has no main\(\)/)])
    // Comments are not read.
    expect(errors(`// uniform mat3 m;\n/* uniform float a; uniform float b;\n*/\n${DRAW}`)).toEqual([])
    expect(errors(DRAW, 'Smoke')).toEqual([expect.stringMatching(/^1:1 A shader's file name is lowercase/)])
    expect(errors(DRAW, 'lucarne')).toEqual([expect.stringMatching(/^1:1 "lucarne" is the engine's prelude/)])
  })

  it("types each shader's values as a game's code writes them", () => {
    const smoke = parseShader('smoke', `uniform float d;\nuniform bool on;\nuniform vec2 w;\nuniform vec4 tint;\nuniform sampler2D mask;\n${DRAW}`)
    expect(shadersType([['big-smoke', smoke], ['sprite', parseShader('sprite', DRAW)]])).toBe(
      "type Shaders = { 'big-smoke': { d: number; on: boolean; w: { x: number; y: number }; tint: string; mask: Sprite }; 'sprite': {} };",
    )
    expect(shadersType([])).toBe('type Shaders = {};')
  })
})
