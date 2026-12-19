import type { StoreGame, StoreItem } from './storeformat.mjs'

export function readStore(root: string): Promise<{ items: StoreItem[]; games: StoreGame[]; errors: string[] }>
export function takeSubmission(root: string, files: ReadonlyMap<string, Uint8Array>): Promise<string>
export const BUILD_DIR: 'dist'
export const WORKER_DIR: 'worker'
export function buildStore(root: string): Promise<StoreItem[]>
export function lucarneStore(place: string): { name: string; configureServer?(server: unknown): void; transformIndexHtml(): { tag: string; attrs: Record<string, string>; injectTo: string }[] }
