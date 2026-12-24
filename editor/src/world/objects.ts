// How the Objects panel of the World page is sorted, without the DOM: the actors and the sprites to
// place, each in the folders their files are in: any folder inside actors/ for an actor, its group
// for a sprite. All the folders are at one level, whatever they are in: a grid of pictures is
// never indented, so a folder in another is a section of its own, named by its path.

import { ACTORS_DIR, classFile } from '../../../server/layout.mjs'
import { byName } from '../grouping'

export interface Section {
  /** Its folder ("city", "enemies/flying"), "" for what is in none. */
  folder: string
  names: string[]
}

/** These things by folder: what is in none first, always there, then each folder by name, after the one it is in. */
export function sectionsOf(names: Iterable<string>, folderOf: (name: string) => string): Section[] {
  const held = new Map<string, string[]>([['', []]])
  for (const name of [...names].sort(byName)) {
    const folder = folderOf(name)
    if (!held.has(folder)) held.set(folder, [])
    held.get(folder)!.push(name)
  }
  // Compared folder by folder: "a/b" comes right after "a", before "a-c".
  const order = (a: string, b: string) => {
    const [x, y] = [a.split('/'), b.split('/')]
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return byName(x[i], y[i])
    return x.length - y.length
  }
  return [...held].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : order(a, b))).map(([folder, list]) => ({ folder, names: list }))
}

/** The folder inside actors/ of each actor in one, by the actor's name, from the game's files. */
export function foldersOfActors(paths: Iterable<string>): Map<string, string> {
  const folders = new Map<string, string>()
  for (const path of paths) {
    const file = classFile(path)
    const folder = path.slice(ACTORS_DIR.length + 1, path.lastIndexOf('/'))
    if (file?.kind === 'actor' && path.lastIndexOf('/') > ACTORS_DIR.length) folders.set(file.name, folder)
  }
  return folders
}
