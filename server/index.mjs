import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, extname } from 'node:path'
import { ZodError } from 'zod'
import { settings, ask, SafeError, transcribe } from './providers.mjs'
import { route, sendToBridge } from './bridge.mjs'

const dir = fileURLToPath(new URL('../dist/', import.meta.url))
const port = Number(process.env.PORT || 4316)
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('Choose a port from 1024 to 65535.')
const cfg = settings(process.env)
const sq = route(process.env)
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
const allowed = new Set(['localhost:' + port, '127.0.0.1:' + port])
await readFile(join(dir, 'index.html')).catch(() => {
  throw new Error('Build the desk with npm run build first.')
})
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  )
  const json = (status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(value))
  }
  const host = req.headers.host
  if (!allowed.has(host)) return json(403, { error: 'Use the local address.' })
  const path = req.url.split('?')[0]
  if (path.startsWith('/api/')) {
    if (req.method === 'GET' && path === '/api/config') {
      return json(200, {
        local: cfg.local,
        localAudio: cfg.localAudio,
        gemini: cfg.gemini,
        whisper: !!cfg.whisper,
        bridge: sq ? { source: sq.source, destination: sq.destination } : null,
      })
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== 'http://' + host ||
      req.headers['content-type'] !== 'application/json'
    )
      return json(403, { error: 'Only same-origin JSON requests are allowed.' })
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 2600000) return json(413, { error: 'Request too large.' })
        chunks.push(chunk)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const abort = new AbortController()
      res.on('close', () => abort.abort())
      if (path === '/api/transcribe') return json(200, await transcribe(body, cfg, abort.signal))
      if (path === '/api/agent') return json(200, await ask(body, cfg, abort.signal))
      if (path === '/api/sq') return json(200, await sendToBridge(body, sq))
      return json(404, { error: 'Unknown endpoint.' })
    } catch (err) {
      if (err instanceof ZodError || err instanceof SyntaxError)
        return json(400, { error: 'Invalid request.' })
      const message =
        path === '/api/sq'
          ? 'Bridge unavailable. Check the operator terminal.'
          : 'Model unavailable. Check the local server settings.'
      return json(502, { error: err instanceof SafeError ? err.message : message })
    }
  }
  if (req.method !== 'GET' || !/^\/(?:assets\/[\w.-]+|capture\.js|index\.html)?$/.test(path))
    return json(404, { error: 'Not found.' })
  try {
    const file = path === '/' ? 'index.html' : path
    const bytes = await readFile(join(dir, file))
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' })
    res.end(bytes)
  } catch {
    json(404, { error: 'Not found.' })
  }
})
server.listen(port, '127.0.0.1', () => console.log('AI SoundGuy · http://127.0.0.1:' + port))
