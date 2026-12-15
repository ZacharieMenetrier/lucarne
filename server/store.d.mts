import type { StoreItem } from './storeformat.mjs'

export function readStore(root: string): Promise<{ items: StoreItem[]; errors: string[] }>
export function takeSubmission(root: string, files: ReadonlyMap<string, Uint8Array>): Promise<string>
export function lucarneStore(folder: string): { name: string; configureServer(server: unknown): void }
