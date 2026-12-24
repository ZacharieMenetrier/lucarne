// What deleting things of the board asks first, one or several at once (spritelist.ts): what the
// maps still use stays, and the question says so.

import { GIT, listed, quoted } from '../grouping'
import { isFont, isTileset, shownName } from '../sprite'

export interface Deletion {
  title: string
  message: string
  /** What goes once confirmed; none when the maps use it all: there is nothing to confirm. */
  remove: string[]
  /** The groups that go with all they hold: those that keep something stay. */
  groups: string[]
}

/**
 * `groups`: the groups deleted, each with what it holds, which goes too. `mapsUsing`: the maps
 * that use a tileset's tiles or place a sprite.
 */
export function deletionOf(selected: readonly string[], mapsUsing: (name: string) => string[], groups: ReadonlyMap<string, readonly string[]> = new Map()): Deletion {
  const names = [...new Set([...selected, ...[...groups.values()].flat()])]
  const used = names.filter((n) => mapsUsing(n).length)
  const remove = names.filter((n) => !used.includes(n))
  const gone = [...groups].filter(([, held]) => !held.some((n) => used.includes(n))).map(([group]) => group)
  if (names.length === 1 && !groups.size) return { ...one(names[0], mapsUsing(names[0])), remove, groups: gone }
  const maps = [...new Set(used.flatMap(mapsUsing))].sort()
  const kept = `${listed(used.map(shownName))}: used by the map${maps.length > 1 ? 's' : ''} ${quoted(maps)}. Erase them from there first.`
  if (!remove.length) return { title: `${names.length === 1 ? '1 item' : `${names.length} items`} in use`, message: `Nothing can be deleted. ${kept}`, remove, groups: gone }
  const onlyGroup = groups.size === 1 && gone.length === 1 && gone[0]
  const whole = gone.length ? `, with the group${gone.length > 1 ? 's' : ''} ${quoted(gone)}` : ''
  return {
    title: onlyGroup && names.length === groups.get(onlyGroup)!.length ? 'Delete group' : remove.length === 1 ? 'Delete 1 item' : `Delete ${remove.length} items`,
    message: `${listed(remove.map(shownName))} will be deleted from the game folder${whole}. ${GIT}${used.length ? ` Not deleted: ${kept}` : ''}`,
    remove,
    groups: gone,
  }
}

function one(name: string, maps: string[]) {
  const shown = shownName(name)
  if (maps.length) {
    const [many, s] = maps.length > 1 ? ['s', ''] : ['', 's']
    return isTileset(name)
      ? { title: 'Tileset in use', message: `“${shown}” cannot be deleted: the map${many} ${quoted(maps)} use${s} its tiles. Erase them from the map first.` }
      : { title: 'Sprite in use', message: `“${shown}” cannot be deleted: the map${many} ${quoted(maps)} place${s} it. Erase it from the map first (Tiles mode, on the sprites).` }
  }
  if (isTileset(name)) return { title: 'Delete tileset', message: `“${shown}” (tiles/${shown}.png) will be deleted from the game folder. ${GIT}` }
  if (isFont(name)) return { title: 'Delete font', message: `“${shown}” (fonts/${shown}.png, and the files with it) will be deleted from the game folder. ${GIT}` }
  return { title: 'Delete sprite', message: `“${name}” (PNG and JSON) will be deleted from the game folder. ${GIT}` }
}
