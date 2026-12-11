// Names: of a sprite, a tileset, a font, a map, a song, a sound, an instrument, an actor. One
// rule for every one of them, the same in the server and the editor: a name is a file's
// name, the one the game's code and the maps call it by, so it is lowercase letters, digits,
// "-" and "_", and starts with a letter or a digit.

export const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/

/** The rule, for a person to read: "lowercase letters, digits, “-” and “_”". */
export const NAME_RULE = 'lowercase letters, digits, “-” and “_”'

/**
 * What is wrong with a name typed for a `kind` of thing ("sprite", "map"…), or null.
 * `taken` says whether another one has that name already; `current` is the thing's own
 * name, when it is renamed.
 */
export function nameError(name, kind, example, taken = () => false, current = undefined) {
  if (!NAME_RE.test(name)) return `Name: ${NAME_RULE} (e.g. ${example}).`
  if (name !== current && taken(name)) return `A${/^[aeiou]/.test(kind) ? 'n' : ''} ${kind} with this name already exists.`
  return null
}

/** `base` if it is free, else `base2`, `base3`… the first that is. */
export function uniqueName(base, taken) {
  if (!taken(base)) return base
  for (let i = 2; ; i++) if (!taken(`${base}${i}`)) return `${base}${i}`
}

/** The class a file of actors/ or services/ exports: its name in PascalCase (big-slime → BigSlime). */
export function className(name) {
  return name
    .split(/[-_]/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join('')
}

/** A name made from a file's: "Flute C5.wav" → "flute-c5"; `fallback` when nothing is left. */
export function nameFromFile(file, fallback) {
  const base = file.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
  const name = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '')
  return NAME_RE.test(name) ? name : fallback
}
