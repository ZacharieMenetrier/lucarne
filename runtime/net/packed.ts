// Messages on the wire, smaller: a snapshot is text full of names and numbers that look
// alike, and deflated it is a quarter of its size. Short messages (a player's buttons, a
// snapshot of a quiet moment) go as they are: deflating them saves nothing, and takes a moment.
//
// The browser deflates off the game's thread and answers later, so a message leaves a moment
// after it was made, and two of them may leave in the other order: only the play channel does
// this, where order is nobody's business (each snapshot says which one it is).

/** Messages at least this long are deflated. */
export const WORTH = 256

/** The bytes of `text` deflated, or `text` itself when it is short. */
export async function pack(text: string): Promise<string | ArrayBuffer> {
  if (text.length < WORTH) return text
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Response(stream).arrayBuffer()
}

/**
 * The text deflated bytes were made from. Throws when they are not deflated text, or when
 * they inflate to more than `most` bytes: a few bytes can be made to inflate to a thousand
 * times as many, so a machine that expects short messages stops reading there.
 */
export async function unpack(bytes: ArrayBuffer, most = Infinity): Promise<string> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > most) {
      void reader.cancel().catch(() => {})
      throw new Error('too long')
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer())
}
