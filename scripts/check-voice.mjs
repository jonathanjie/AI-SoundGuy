// Run only against your own local server with a synthetic authorized command WAV.
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { strict as assert } from 'node:assert'
const wav = resolve(process.argv[2] || '')
if (!wav.endsWith('.wav') || !existsSync(wav))
  throw new Error('Pass a WAV of “Mute the guitar” as the first argument.')
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + wav,
  ],
})
try {
  const p = await browser.newPage()
  const button = (name) => p.getByRole('button', { name, exact: true })
  await p.goto('http://127.0.0.1:' + Number(process.env.PORT || 4316), { waitUntil: 'networkidle' })
  await button('Voice command').click()
  await p.getByText(/Record 4 seconds for your local Whisper server/).waitFor()
  const req = p.waitForResponse((r) => r.url().endsWith('/api/transcribe'), { timeout: 40000 })
  await button('Start dictation').click()
  const result = await (await req).json()
  console.log('Local Whisper:', result)
  await p.waitForFunction(() => Boolean(document.querySelector('textarea').value), null, {
    timeout: 5000,
  })
  assert.match(await p.locator('textarea').inputValue(), /mute (the )?guitar/i)
  assert.equal(await button('Mute Guitar').getAttribute('aria-pressed'), 'false')
  await button('Send message').click()
  await p.locator('[aria-label="Mute Guitar"][aria-pressed="true"]').waitFor({ timeout: 5000 })
  console.log('Voice capture → transcription → review → submit → virtual guitar mute passed.')
} finally {
  await browser.close()
}
