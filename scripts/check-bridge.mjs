// Browser → loopback gateway → Unix socket → actual Rust fixture. Never uses Ethernet.
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'

const tmp = await mkdtemp('/tmp/soundguy-')
const sock = join(tmp, 'desk.sock')
const op = spawn('./bridge/target/debug/sq6', ['operator', 'bridge/fixture.json', sock], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: op.stdout })[Symbol.asyncIterator]()
const next = async () => JSON.parse((await lines.next()).value)
async function operator(cmd) {
  op.stdin.write(cmd + '\n')
  return next()
}
let server, browser
try {
  assert.equal((await next()).armed, true)
  const before = await operator('fixture')
  server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      PORT: '4398',
      GEMINI_API_KEY: '',
      GEMINI_MODEL: '',
      LOCAL_MODEL: '',
      WHISPER_URL: '',
      SQ_SOCKET: sock,
      SQ_SOURCE: 'Test vocal',
      SQ_DESTINATION: 'Spare aux',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Server did not start')
    }),
  ])
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const p = await browser.newPage()
  const button = (name) => p.getByRole('button', { name, exact: true })
  await p.goto('http://127.0.0.1:4398', { waitUntil: 'networkidle' })
  await button('Lower lead vocal by 2 dB').click()
  assert.deepEqual(await operator('fixture'), before)
  await button('Settings').click()
  await button('Read send').click()
  await p.getByText(/Fixture · Input 40 → Aux 5 · Raw 12823/).waitFor()
  await button('Propose').click()
  await p.getByText(/Review the route and expiry/).waitFor()
  const { pending } = await operator('status')
  assert.equal(pending.to.approx_db, -18)
  assert.deepEqual(await operator('fixture'), before)
  const bad = await p.evaluate(
    async (id) =>
      (
        await fetch('/api/sq', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve', id }),
        })
      ).status,
    pending.id,
  )
  assert.equal(bad, 400)
  assert.deepEqual(await operator('fixture'), before)
  assert.equal((await operator('approve ' + pending.id)).verified.approx_db, -18)
  await button('Read send').click()
  await p.getByText(/Fixture · Input 40 → Aux 5 · Raw 13059/).waitFor()
  assert.deepEqual((await operator('undo ' + pending.id)).verified, before.send)
  assert.deepEqual(await operator('fixture'), { ...before, writes: 2 })
  console.log(
    'Browser and Rust fixture passed: read → propose → browser approval blocked → operator applied → browser readback → exact undo.',
  )
} finally {
  await browser?.close()
  server?.kill()
  op.stdin.end('quit\n')
  if (op.exitCode === null) await once(op, 'exit')
  await rm(tmp, { recursive: true, force: true })
}
