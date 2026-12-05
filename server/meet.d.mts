export const BODY_LIMIT: number
export class Meeting {
  constructor(options?: { ice?: unknown[] | (() => Promise<unknown[]>); random?: () => number; now?: () => number })
  handle(route: string, body: Record<string, unknown>, client?: string): Promise<any>
}
export function lucarneMeet(): { name: string; configureServer(server: unknown): void }
