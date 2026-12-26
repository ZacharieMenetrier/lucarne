// What the server's own routes (fs-plugin.mjs, plugins.mjs) share: who may ask, and how they answer.

const MAX_BODY = 32 * 1024 * 1024

/**
 * Refuses requests from another site (the server only listens locally, but a web page open in the
 * browser could still call it).
 */
export function checkOrigin(req) {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') throw httpError(403, 'Origin rejected')
  const origin = req.headers.origin
  // "null" from a sandboxed frame or a file:// page is no URL: refused too.
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) throw httpError(403, 'Origin rejected')
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

/**
 * A route's handler, its errors answered as text: one made by `httpError` with its status, any
 * other, which is a bug, with 500 and in the terminal.
 */
export function answering(handle, logger) {
  return (req, res) => {
    handle(req, res).catch((err) => {
      res.statusCode = err.status ?? 500
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end(err.status ? err.message : `Server error: ${err.message}`)
      if (!err.status) logger.error(`[lucarne] ${err.stack ?? err}`)
    })
  }
}

export function sendJson(res, value) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

export function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        // The rest is read and dropped: cut off here, the browser would never get the answer.
        chunks.length = 0
        reject(httpError(413, 'File too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
