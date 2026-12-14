export const VALUE_FLOATS: 16
export const PRELUDE: 'lucarne'
export type ValueType = 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'sampler2D'
export const VALUE_TYPES: Record<ValueType, { size: number; ts: string }>
export interface ShaderValue {
  name: string
  type: Exclude<ValueType, 'sampler2D'>
  /** Where its numbers start among the quad's 16. */
  at: number
  /** Its default, as numbers. */
  value: number[]
}
export interface ShaderError {
  line: number
  col: number
  message: string
}
export interface ParsedShader {
  source: string
  values: ShaderValue[]
  inputs: string[]
  errors: ShaderError[]
}
export function parseShader(name: string, text: string): ParsedShader
export function replacingErrors(name: string, own: ParsedShader, base: ParsedShader): ShaderError[]
export function shadersType(shaders: [string, ParsedShader][]): string
