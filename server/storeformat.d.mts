export const ITEMS_DIR: 'items'
export const ITEM_FILE: 'item.json'
export const CODE_FOLDERS: string[]
export const KINDS: { label: string; folders: string[] }[]
export function kindsIn(files: readonly string[]): number
export const ITEM_FOLDERS: string[]
export function fileError(file: string): string | null
export function hasCode(files: readonly string[]): boolean
export function importsOf(file: string, text: string): string[]
export type License = 'CC0-1.0' | 'CC-BY-4.0'
export const LICENSES: Record<License, { name: string; about: string; url: string }>
export const MAX_LINE: number
export const MAX_DESCRIPTION: number
export const MAX_FILES: number
export const MAX_BYTES: number
export const MAX_PACKED: number
/** An item as the store's index lists it. */
export interface StoreItem {
  name: string
  title: string
  author: string
  /** What it is, in a sentence. */
  description: string
  license: License
  files: string[]
}
export function checkItem(name: string, files: ReadonlyMap<string, Uint8Array>): StoreItem
export function packItem(files: ReadonlyMap<string, Uint8Array>): string
export function unpackItem(text: string): Map<string, Uint8Array>
