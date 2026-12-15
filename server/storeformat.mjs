// What a store holds (decisions/store.md), shared by the server (store.mjs, which reads a
// store's folder) and the editor, which adds its items to a game.

import { SOUNDS_DIR, SPRITES_DIR } from './layout.mjs'

/** A store's items are folders of this one: items/<name>/. */
export const ITEMS_DIR = 'items'
/** What an item says of itself: its title, its author and its license. */
export const ITEM_FILE = 'item.json'
/** The folders of an item: art and sounds, never code. */
export const ITEM_FOLDERS = [SPRITES_DIR, SOUNDS_DIR]

/** The licenses an item may have: its name for a person, and its text online. */
export const LICENSES = {
  'CC0-1.0': { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'CC-BY-4.0': { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
}
