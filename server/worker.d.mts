export class Rooms {
  constructor()
  fetch(request: Request): Promise<Response>
}
export const STUN: { urls: string }[]
declare const handler: { fetch(request: Request, env: unknown): Promise<Response> }
export default handler
