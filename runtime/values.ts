// Declarations: what the editor can set on an actor, and how a value read from a file is
// checked.
//
// The code declares, the editor sets. An actor declares what the editor may set in its class
// header, and nothing else is ever editable:
//
//   export default class Guard extends Actor.with({
//     box: sprite('guard').box('solid'),   // the engine's box (not editable)
//     layer: 'main',                   // the engine's layer (not editable; see layers.ts)
//     face: sprite('guard'),           // a sprite, picked per placed guard
//     speed: number(0.5),
//     mode: oneOf('idle', 'patrol'),   // 'idle' | 'patrol', a dropdown in the editor
//     post: place(),                   // Place | null
//     says: text('guard-halt'),        // a text of the Texts page, by its name
//   }) {
//     #facing = 1                      // a plain field: the actor's own state, never shown
//   }
//
// A value set in the editor is data, on the map, for one placed guard: the declared default
// holds for every other. A value is the declared default, then the map's, then spawn's: the
// last set wins (see `spawn` in world.ts).
//
// The schema is read from the class (`Actor.with` keeps it there), never from an instance:
// nothing is guessed from what a field happens to hold.

import { Box, type Rect } from './collision'
import { Sprite, findSprite } from './sprites'
import { layerIndex } from './layers'
import { tagSlot, type Tag } from './tags'
import { textProblem, type TextName } from './texts'

/** What a declaration holds, which says how the editor edits it. */
export type Kind = 'number' | 'string' | 'text' | 'flag' | 'place' | 'oneOf' | 'link' | 'sprite'

/**
 * A place in the world: a map, and a point in it. In a map file (and in the editor) the
 * point is in game pixels from the map's top left corner, as a placed actor's feet are, so
 * it moves with its map; in the game it is in the world, like every position.
 */
export interface Place {
  map: string
  x: number
  y: number
}

/** A declaration in an actor's header, made by `number()`, `text()`… `T` is its value in the code. */
export interface Decl<T> {
  /** What it declares. */
  readonly declares: Kind
  /** Only for TypeScript: the type of the value the actor gets. Never set. */
  readonly valueType?: T
}

/** A declaration as the engine keeps it. */
class Declaring<T> implements Decl<T> {
  constructor(
    readonly declares: Kind,
    /** The default: a number, a string, a text's name, true/false, null (place, link, no text), or a Sprite. */
    readonly fallback: unknown,
    /** A oneOf's options, in order. */
    readonly options: readonly string[] | null = null,
    /** A link's class: only actors of that class (or extending it) may be its target. */
    readonly target: Function | null = null,
  ) {}
}

/** A number: a field in the editor, a number in the map file. */
export function number(value = 0): Decl<number> {
  if (!Number.isFinite(value)) throw new Error(`number(${value}): the default is a number.`)
  return new Declaring('number', value)
}

/**
 * Any string: a field in the editor, a string in the map file. The game does what it wants with
 * it. For words a player reads, prefer `text()`: they are written with all the others, and translated.
 */
export function string(value = ''): Decl<string> {
  if (typeof value !== 'string') throw new Error(`string(${JSON.stringify(value)}): the default is a string.`)
  return new Declaring('string', value)
}

/**
 * A text of the game, by its name on the Texts page (texts.json): what a sign or a villager says.
 * Picked in the editor, a name in the map file; actors with the same one say the same thing.
 * `player.text()` gives its words:
 *
 *   says: text('guard-halt')                        // in the header
 *   screen.text(screen.viewer.text(this.says), 0, -24, '#f4f4f4')
 *
 * `text()` is null until a map picks one: an actor that may say nothing. A text that takes values
 * (`{n} coins`) is the code's to give, never an actor's.
 */
export function text(): Decl<TextName | null>
export function text(name: TextName): Decl<TextName>
export function text(name: TextName | null = null): Decl<TextName | null> {
  if (name !== null && typeof name !== 'string') throw new Error(`text(${JSON.stringify(name)}): the default is the name of a text: text('guard-halt').`)
  return new Declaring('text', name)
}

/** True or false: a switch in the editor. (`switch` is a word JavaScript keeps, hence `flag`.) */
export function flag(value = false): Decl<boolean> {
  if (typeof value !== 'boolean') throw new Error(`flag(${JSON.stringify(value)}): the default is true or false.`)
  return new Declaring('flag', value)
}

/**
 * A place in the world, set on the World page by dragging an arrow from the placed actor to
 * where it leads (a door, a respawn point, a patrol's stop). In the game it is `{ map, x, y }`,
 * in world pixels, or null while it leads nowhere.
 */
export function place(): Decl<Place | null> {
  return new Declaring('place', null)
}

/** One of a few words: a dropdown in the editor. The default is the first. */
export function oneOf<const T extends readonly string[]>(...options: T): Decl<T[number]> {
  if (options.length === 0 || !options.every((o) => typeof o === 'string')) throw new Error('oneOf(…) takes its options, as text: oneOf(\'idle\', \'patrol\').')
  if (new Set(options).size !== options.length) throw new Error(`oneOf(${options.map((o) => JSON.stringify(o)).join(', ')}): each option once.`)
  return new Declaring('oneOf', options[0], options)
}

/**
 * A link to one placed actor of that class (or of a class extending it), set on the World
 * page with Pick. Read in the code, it is that actor, or null: unset, or removed since. The
 * map holds the target's id, and the link is looked up on every read, so it never holds an
 * actor that was removed.
 */
export function link<T>(Type: abstract new (...a: any) => T): Decl<T | null> {
  if (typeof Type !== 'function') throw new Error('link(Type) takes a class of actors: link(Door).')
  return new Declaring('link', null, null, Type)
}

/**
 * A declaration read on its own, named `name` (render.ts's values, see screen.ts), or null
 * when `d` is no declaration. Its default is `value`.
 */
export function declarationOf(name: string, d: unknown): Declaration | null {
  if (!(d instanceof Declaring)) return null
  const made: Declaration = { name, kind: d.declares, value: d.fallback }
  if (d.options) made.options = d.options
  if (d.target) made.target = d.target
  return made
}

/** A declaration as the editor and the engine read it from a class (see `schemaOf`). */
export interface Declaration {
  name: string
  kind: Kind
  /** Its default, as data: a sprite's name for a sprite, null for a place, a link or no text. */
  value: unknown
  /** A oneOf's options. */
  options?: readonly string[]
  /** A link's class. */
  target?: Function
}

/** What a class declares: its declarations in header order (its parents' first), its box and its layer. */
export interface Schema {
  declarations: readonly Declaration[]
  /** The default of each declaration as the actor gets it (a Sprite for a sprite). */
  defaults: ReadonlyMap<string, unknown>
  box: Box | null
  /** Its layer's name (see layers.ts), null for the default layer. */
  layer: string | null
}

export const EMPTY_SCHEMA: Schema = { declarations: [], defaults: new Map(), box: null, layer: null }

const KIND_WORDS: Record<Kind, string> = {
  number: 'a number',
  string: 'a string',
  text: 'a text',
  flag: 'a flag',
  place: 'a place',
  oneOf: 'a oneOf',
  link: 'a link',
  sprite: 'a sprite',
}

/**
 * The schema of a class whose parent has `parent`, with `header` added: what `Actor.with`
 * keeps on the class it makes. Throws on a key that is no declaration, or a parent's key
 * declared again as another kind.
 */
export function extendSchema(parent: Schema, header: Record<string, unknown>, parentName: string): Schema {
  if (!header || typeof header !== 'object') throw new Error(`Actor.with({ … }) takes the declarations: { speed: number(1) }.`)
  const declarations = [...parent.declarations]
  const defaults = new Map(parent.defaults)
  let box = parent.box
  let layer = parent.layer
  for (const [name, d] of Object.entries(header)) {
    if (name === 'box') {
      box = checkBox(d, `box in the header of a class extending ${parentName}`)
      continue
    }
    if (name === 'layer') {
      layerIndex(d, `layer in the header of a class extending ${parentName}`)
      layer = d as string
      continue
    }
    let made: Declaration
    let fallback: unknown
    if (d instanceof Sprite) {
      made = { name, kind: 'sprite', value: d.name }
      fallback = d
    } else if (d instanceof Declaring) {
      made = { name, kind: d.declares, value: d.fallback }
      if (d.options) made.options = d.options
      if (d.target) made.target = d.target
      fallback = d.fallback
    } else {
      throw new Error(`"${name}" in the header of a class extending ${parentName} is not a declaration: use number(), string(), text(), flag(), place(), oneOf(), link() or sprite().`)
    }
    const i = declarations.findIndex((x) => x.name === name)
    if (i >= 0) {
      const before = declarations[i]
      if (before.kind !== made.kind) throw new Error(`${name} is ${KIND_WORDS[before.kind]} in ${parentName}: a class extending it declares it again only as ${KIND_WORDS[before.kind]}, to change its default.`)
      // Declared again: the default changes, the place in the list stays the parent's.
      declarations[i] = made
    } else declarations.push(made)
    defaults.set(name, fallback)
  }
  return { declarations, defaults, box, layer }
}

/**
 * A box written in code: a rectangle, and its tag (the first tag, "solid", when it names
 * none), as `{ x, y, width, height, tag }`. A box read from the art (`sprite.box(tag)`) is one.
 */
export type BoxInit = Rect & { tag?: Tag }

/** A box, frozen (null for none); throws, saying `where`, for anything else. */
export function checkBox(v: unknown, where: string): Box | null {
  if (v === null || v === undefined) return null
  if (v instanceof Box) return v
  const b = v as BoxInit
  const ok = typeof b === 'object' && [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n)) && b.width >= 0 && b.height >= 0
  if (!ok) throw new Error(`${where}: a box is { x, y, width, height }, numbers, its size not below 0, maybe with a tag (or null).`)
  return new Box(b.x, b.y, b.width, b.height, b.tag === undefined ? 0 : tagSlot(b.tag, where))
}

/** Is it a place: a map's name and a point, nothing else? */
export function isPlace(v: unknown): v is Place {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const p = v as Record<string, unknown>
  return Object.keys(p).length === 3 && typeof p.map === 'string' && Number.isFinite(p.x) && Number.isFinite(p.y)
}

/** Is it a value of that declaration, as a map file holds it? */
export function isFileValue(d: Declaration, v: unknown): boolean {
  switch (d.kind) {
    case 'number':
      return typeof v === 'number' && Number.isFinite(v)
    case 'string':
      return typeof v === 'string'
    case 'text':
      // None only where the header has none: `text('hi')` is never null in the code.
      return typeof v === 'string' || (v === null && d.value === null)
    case 'flag':
      return typeof v === 'boolean'
    case 'place':
      return v === null || isPlace(v)
    case 'oneOf':
      return typeof v === 'string' && d.options!.includes(v)
    case 'link':
      return v === null || (typeof v === 'string' && v.length > 0)
    case 'sprite':
      return typeof v === 'string'
  }
}

/** What a declaration's value must be in a map file, for an error. */
export function shapeOf(d: Declaration): string {
  switch (d.kind) {
    case 'number':
      return 'a number'
    case 'string':
      return 'a string'
    case 'text':
      return `the name of a text${d.value === null ? ', or null' : ''}`
    case 'flag':
      return 'true or false'
    case 'place':
      return 'a place, { "map": …, "x": …, "y": … }, or null'
    case 'oneOf':
      return `one of ${d.options!.map((o) => JSON.stringify(o)).join(', ')}`
    case 'link':
      return "the id of a placed actor (a text), or null"
    case 'sprite':
      return "a sprite's name"
  }
}

/** A copy that shares nothing: two actors never share a place. */
export function copyValue<T>(v: T): T {
  return (v && typeof v === 'object' && !(v instanceof Sprite) ? { ...v } : v) as T
}

/**
 * Checks values read from a file against a class's schema, and returns them as the actor gets
 * them (a Sprite for a sprite's name; places and links as in the file). Throws on a name that is
 * not declared, or a value of the wrong kind, saying where: `file` ("maps/village.json") and
 * `actor` ("villager").
 */
export function checkValues(values: Record<string, unknown>, schema: Schema, file: string, actor: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, v] of Object.entries(values)) {
    const d = schema.declarations.find((x) => x.name === name)
    if (!d) {
      const known = schema.declarations.map((x) => x.name).join(', ') || 'none'
      throw new Error(`${file} sets "${name}", but the ${actor} declares nothing named so (its declarations: ${known}). Declare it in the header of ${actor}.ts, or remove it in the editor.`)
    }
    if (!isFileValue(d, v)) throw new Error(`${file}: "${name}" of the ${actor} must be ${shapeOf(d)}, not ${JSON.stringify(v)}.`)
    if (d.kind === 'sprite') {
      const s = findSprite(v as string)
      if (!s) throw new Error(`${file}: "${name}" of the ${actor} is the sprite "${v}", and there is no sprites/${v}.png. Pick another in the editor.`)
      out[name] = s
    } else if (d.kind === 'text' && v !== null) {
      const wrong = textProblem(v as string)
      if (wrong) throw new Error(`${file}: "${name}" of the ${actor} is the text "${v}": ${wrong}`)
      out[name] = v
    } else out[name] = copyValue(v)
  }
  return out
}
