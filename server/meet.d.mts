export class Meeting {
  constructor(options?: { ice?: unknown[]; random?: () => number; now?: () => number })
  handle(route: string, body: Record<string, unknown>): Promise<any>
}
export function lucarneMeet(): { name: string; configureServer(server: unknown): void }
