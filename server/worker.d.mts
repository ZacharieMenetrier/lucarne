export class Rooms {
  constructor(state: unknown, env: Record<string, unknown>)
  fetch(request: Request): Promise<Response>
}
export function iceServers(env: Record<string, unknown>): Promise<{ urls: string | string[] }[]>
declare const handler: { fetch(request: Request, env: unknown): Promise<Response> }
export default handler
