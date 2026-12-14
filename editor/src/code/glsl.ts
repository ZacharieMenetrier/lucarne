// GLSL ES 3.00 for CodeMirror, as much as the Code page needs of a shader: its colors, the
// indent inside braces, and what ⌘/ comments with. Written here as a short tokenizer: the
// language's words are few and fixed. Errors stay the build's (server/shaders.mjs) and Play's.

import { StreamLanguage, type StringStream } from '@codemirror/language'

const KEYWORDS = new Set(
  ('attribute break case centroid const continue default discard do else flat for highp if in inout invariant layout ' +
    'lowp mediump out precision return smooth struct switch uniform varying while').split(' '),
)

/** The built-in types, and the prelude's one (`Input`). */
const TYPE = /^(?:void|bool|int|uint|float|[biu]?vec[234]|mat[234](?:x[234])?|[iu]?sampler(?:2D|3D|Cube|2DArray)(?:Shadow)?|Input)$/

/** A name written as a struct's is (`Light`), unlike a constant (`PI`). */
const STRUCT_NAME = /^[A-Z].*[a-z]/

const NUMBER = /^(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)[uU]?/

export interface GlslState {
  /** Inside a comment left open at the end of a line. */
  comment: boolean
  /** How many braces and parentheses are open. */
  depth: number
}

function comment(stream: StringStream, state: GlslState): string {
  state.comment = !stream.skipTo('*/')
  if (state.comment) stream.skipToEnd()
  else stream.pos += 2
  return 'comment'
}

/** The next token, as the name of its highlighting tag; null for what stays plain. */
export function token(stream: StringStream, state: GlslState): string | null {
  if (state.comment) return comment(stream, state)
  if (stream.eatSpace()) return null
  if (stream.match('//')) {
    stream.skipToEnd()
    return 'comment'
  }
  if (stream.match('/*')) return comment(stream, state)
  if (stream.match(/^#\s*\w+/)) return 'keyword'
  if (stream.match(NUMBER)) return 'number'
  // A field or a swizzle (`.rgb`); a number like `.5` was read above.
  if (stream.match(/^\.[A-Za-z_]\w*/)) return 'propertyName'
  const word = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null
  if (word) {
    const name = word[0]
    if (name === 'true' || name === 'false') return 'bool'
    if (KEYWORDS.has(name)) return 'keyword'
    if (TYPE.test(name) || STRUCT_NAME.test(name)) return 'typeName'
    return stream.match(/^\s*\(/, false) ? 'variableName.function' : 'variableName'
  }
  const c = stream.next()!
  if (c === '{' || c === '(' || c === '[') {
    state.depth++
    return 'bracket'
  }
  if (c === '}' || c === ')' || c === ']') {
    state.depth = Math.max(0, state.depth - 1)
    return 'bracket'
  }
  return /[;,.]/.test(c) ? 'punctuation' : 'operator'
}

export const glsl = StreamLanguage.define<GlslState>({
  name: 'glsl',
  startState: () => ({ comment: false, depth: 0 }),
  token,
  // One step in per bracket open, one out for the line that closes it.
  indent: (state, textAfter, context) => (state.comment ? null : Math.max(0, state.depth - (/^\s*[})\]]/.test(textAfter) ? 1 : 0)) * context.unit),
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } }, indentOnInput: /^\s*\}$/ },
})
