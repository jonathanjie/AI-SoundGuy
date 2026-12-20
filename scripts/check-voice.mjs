// Run only against your own local server with a synthetic authorized command WAV.
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { strict as assert } from 'node:assert'
const useModel = process.argv.includes('--model')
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
  if (useModel) {
    await button('Settings').click()
    await p.getByLabel('Provider').selectOption('local')
    await button('Use assistant').click()
  }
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
  const request = useModel ? p.waitForRequest((r) => r.url().endsWith('/api/agent')) : null
  await button('Send message').click()
  if (request) {
    const payload = (await request).postDataJSON()
    assert.equal(payload.provider, 'local')
    assert.equal(payload.text, result.text)
    assert.equal(payload.listen, undefined)
    await button('Apply to virtual desk').waitFor({ timeout: 65000 })
    const preview = await p.locator('.chat-pane .proposal').innerText()
    console.log('LLM chat preview:', preview)
    assert.match(preview, /Guitar · mute off → on/)
    assert.equal(await button('Mute Guitar').getAttribute('aria-pressed'), 'false')
    await button('Apply to virtual desk').click()
  }
  await p.locator('[aria-label="Mute Guitar"][aria-pressed="true"]').waitFor({ timeout: 5000 })
  await button('Undo').click()
  assert.equal(await button('Mute Guitar').getAttribute('aria-pressed'), 'false')
  console.log(
    'Voice capture → transcription → review → submit → virtual guitar mute → undo passed.',
  )
} finally {
  await browser.close()
}
