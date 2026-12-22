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
        reject(httpError(413, 'File too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
