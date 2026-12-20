import { createConnection } from 'node:net'
import { z } from 'zod'
import { SafeError } from './providers.mjs'

// One configured path and pair of aliases, never a client-supplied destination.
export function route(env) {
  const { SQ_SOCKET: socket, SQ_SOURCE: source, SQ_DESTINATION: destination } = env
  return socket && source && destination ? { socket, source, destination } : null
}
const request = z.union([
  z.object({ action: z.literal('read') }).strict(),
  z.object({ action: z.literal('propose'), db: z.number().int().min(-24).max(-16) }).strict(),
])
export function sendToBridge(body, config) {
  if (!config) throw new SafeError('SQ bridge is disabled.')
  const cmd = request.parse(body)
  const { source, destination, socket } = config
  const message =
    cmd.action === 'read'
      ? { name: 'read_send', arguments: { source, destination } }
      : { name: 'propose_send', arguments: { source, destination, db: cmd.db } }
  return new Promise((resolve, reject) => {
    const conn = createConnection({ path: socket }, () => conn.end(JSON.stringify(message)))
    let data = ''
    conn.setEncoding('utf8')
    conn.setTimeout(8500, () =>
      conn.destroy(new SafeError('Bridge response timed out. Inspect the operator terminal.')),
    )
    conn.on('data', (chunk) => {
      data += chunk
      if (data.length > 8192) conn.destroy(new Error('Invalid bridge reply'))
    })
    conn.on('error', reject)
    conn.on('end', () => {
      try {
        const { Ok, Err } = JSON.parse(data)
        if (Err) throw new SafeError(String(Err).slice(0, 200))
        if (!Ok?.route || Ok.route.source !== source || Ok.route.destination !== destination)
          throw new Error('Unexpected route')
        delete Ok.route.ip
        resolve(Ok)
      } catch (err) {
        reject(err)
      }
    })
  })
}
