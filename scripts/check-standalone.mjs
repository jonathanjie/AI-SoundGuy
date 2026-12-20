import { chromium } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { strict as assert } from 'node:assert'
const html = readFileSync('dist/AI-SoundGuy.html')
const requests = []
const server = createServer((req, res) => {
  requests.push(req.url)
  if (req.url !== '/') {
    res.writeHead(404)
    res.end()
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
})
try {
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const button = (name) => p.getByRole('button', { name, exact: true })
  await p.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'networkidle' })
  await button('Lower lead vocal by 2 dB').click()
  assert.match(await p.locator('[data-channel="6"] .readout').innerText(), /-7\.0/)
  await button('Listen and mix').click()
  await button('Analyze once').click()
  await p.getByText('Peak · dBFS').waitFor({ timeout: 12000 })
  await button('Pause').click()
  assert.deepEqual(requests, ['/'])
  assert.deepEqual(errors, [])
  console.log(
    'Standalone HTML passed: one HTTP document, no additional assets or services, chat and Web Audio analysis operational.',
  )
} finally {
  server.close()
  await browser.close()
}
