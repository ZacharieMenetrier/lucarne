export const ITEMS_DIR: 'items'
export const ITEM_FILE: 'item.json'
export const THUMBNAIL_FILE: 'thumbnail.png'
export const THUMBNAIL_SIZE: number
export const MAX_THUMBNAIL_BYTES: number
export const CODE_FOLDERS: string[]
export const KINDS: { label: string; folders: string[] }[]
export function kindsIn(files: readonly string[]): number
export const ITEM_FOLDERS: string[]
export function fileError(file: string): string | null
export function hasCode(files: readonly string[]): boolean
export function mapItemFiles(map: unknown): string[]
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
  /** It comes with a picture, `THUMBNAIL_FILE`, which `files` does not list. */
  thumbnail?: true
}
export function checkItem(name: string, files: ReadonlyMap<string, Uint8Array>): StoreItem
export function checkSubmission(files: ReadonlyMap<string, Uint8Array>): StoreItem
export const GAMES_DIR: 'games'
export const GAME_SITES: Record<string, string>
export const MAX_PICTURE_BYTES: number
export const MAX_PICTURE_SIZE: number
/** A game made with Lucarne, as the store's index lists it: its picture is games/<name>.png. */
export interface StoreGame {
  name: string
  title: string
  author: string
  /** What it is, in a sentence. */
  description: string
  /** Where it is played, on one of `GAME_SITES`. */
  url: string
}
export function gameSite(url: string): string | null
export function checkGame(name: string, files: ReadonlyMap<string, Uint8Array>): StoreGame
export function packItem(files: ReadonlyMap<string, Uint8Array>): string
export function unpackItem(text: string): Map<string, Uint8Array>
