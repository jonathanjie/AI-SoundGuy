// Optional real multimodal-model test with only the bundled synthesizer.
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { strict as assert } from 'node:assert'
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto('http://127.0.0.1:' + Number(process.env.PORT || 4316), {
    waitUntil: 'networkidle',
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Select Bass').click()
  // Exaggerate one band deliberately for a repeatable test.
  await page.getByRole('slider', { name: 'Low EQ', exact: true }).press('End')
  await button('Listen and mix').click()
  await page.getByLabel('Audio source').selectOption('channel')
  await page.getByLabel('Analyzer').selectOption('localAudio')
  const request = page.waitForRequest((r) => r.url().endsWith('/api/agent'), { timeout: 15000 })
  const response = page.waitForResponse((r) => r.url().endsWith('/api/agent'), { timeout: 135000 })
  await button('Analyze once').click()
  const { provider, listen } = (await request).postDataJSON()
  assert.equal(provider, 'localAudio')
  const clip = Buffer.from(listen.audio, 'base64')
  assert.equal(clip.subarray(0, 4).toString(), 'RIFF')
  console.log('Synthetic bass clip:', clip.length, 'bytes,', listen.metrics)
  const reply = await (await response).json()
  console.log('Local model:', JSON.stringify(reply))
  if (reply.error) throw Error('Local model call failed')
  await page.locator('.listen .note,.listen [role=alert]').first().waitFor()
  assert.equal(await page.locator('.listen [role=alert]').count(), 0, 'Invalid model proposal')
  assert.ok(reply.changes.length <= 1)
  if (reply.changes.length === 0) {
    console.log('Model recommended no change.')
  } else {
    assert.equal(reply.changes[0].channel, 3)
    const apply = button('Apply to virtual desk')
    await apply.click({ timeout: 5000 })
    console.log('Applied in simulator:', await page.locator('.listen .detail').innerText())
    await button('Undo last move').click()
    await page.getByRole('slider', { name: 'Low EQ', exact: true }).evaluate((el) => {
      if (el.value !== '9') throw new Error('Undo failed')
    })
    console.log('Undo verified.')
  }
  await button('Pause').click()
} finally {
  await browser.close()
}
