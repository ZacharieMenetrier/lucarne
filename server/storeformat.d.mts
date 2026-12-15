export const ITEMS_DIR: 'items'
export const ITEM_FILE: 'item.json'
export const ITEM_FOLDERS: string[]
export type License = 'CC0-1.0' | 'CC-BY-4.0'
export const LICENSES: Record<License, { name: string; url: string }>
/** An item as the store's index lists it. */
export interface StoreItem {
  name: string
  title: string
  author: string
  license: License
  files: string[]
}
