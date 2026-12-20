// Optional real multimodal-model test with only the bundled synthesizer.
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { strict as assert } from 'node:assert'
const auto = process.argv.includes('--auto')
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
  if (process.argv.includes('--hot')) {
    // Force a clear headroom problem on the virtual strip only.
    const level = page.getByLabel('Selected level in dB')
    await level.fill('5')
    await level.press('Enter')
  }
  await button('Listen and mix').click()
  await page.getByLabel('Audio source').selectOption('channel')
  await page.getByLabel('Analyzer').selectOption('localAudio')
  if (auto) await page.getByLabel('Auto-adjust virtual faders & EQ').check()
  const request = page.waitForRequest((r) => r.url().endsWith('/api/agent'), { timeout: 15000 })
  const response = page.waitForResponse((r) => r.url().endsWith('/api/agent'), { timeout: 135000 })
  await button(auto ? 'Start auto-mix' : 'Analyze once').click()
  const { provider, listen } = (await request).postDataJSON()
  assert.equal(provider, 'localAudio')
  const clip = Buffer.from(listen.audio, 'base64')
  assert.equal(clip.subarray(0, 4).toString(), 'RIFF')
  if (listen.metrics.peak > 0) {
    assert.ok(listen.trimDb < 0, 'The model WAV should preserve over-range samples')
    let peak = 0
    for (let i = 44; i < clip.length; i += 2) peak = Math.max(peak, Math.abs(clip.readInt16LE(i)))
    assert.ok(peak >= 29489 && peak <= 29492, 'Expected a 0.9 peak after encoding')
  }
  console.log(
    'Synthetic bass clip:',
    clip.length,
    'bytes,',
    listen.metrics,
    'WAV trim:',
    listen.trimDb,
  )
  const reply = await (await response).json()
  console.log('Local model:', JSON.stringify(reply))
  if (reply.error) throw Error('Local model call failed')
  await page.locator('.listen .note,.listen [role=alert]').first().waitFor()
  assert.equal(await page.locator('.listen [role=alert]').count(), 0, 'Invalid model proposal')
  assert.ok(reply.changes.length <= 1)
  const { channels } = (await request).postDataJSON()
  const before = channels.find((c) => c.id === 3)
  const fields = {
    level: 'Selected level in dB',
    low: 'Low EQ',
    lowMid: 'Low mid EQ',
    highMid: 'High mid EQ',
    high: 'High EQ',
  }
  const controls = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(fields).map(async ([field, name]) => [
          field,
          Number(await page.getByLabel(name, { exact: true }).inputValue()),
        ]),
      ),
    )
  const baseline = Object.fromEntries(Object.keys(fields).map((field) => [field, before[field]]))
  const op = reply.changes[0]
  if (!op || op.value === before[op.field]) {
    console.log('Model recommended no change.')
    assert.deepEqual(await controls(), baseline)
  } else {
    assert.equal(op.channel, 3)
    assert.ok(op.field in fields)
    assert.ok(Math.abs(op.value - before[op.field]) <= 2.00001)
    if (auto) {
      await page.locator('.listen .detail').first().waitFor({ timeout: 3000 })
      await page.getByRole('button', { name: /^Stop ·/ }).click({ timeout: 3000 })
    } else {
      assert.deepEqual(await controls(), baseline)
      await button('Apply to virtual desk').click({ timeout: 5000 })
    }
    assert.deepEqual(await controls(), { ...baseline, [op.field]: op.value })
    console.log(
      auto ? 'Auto-adjusted:' : 'Applied after review:',
      await page.locator('.listen .detail').innerText(),
    )
    if (process.env.CHECK_SCREENSHOT) await page.screenshot({ path: process.env.CHECK_SCREENSHOT })
    await button('Undo last move').click()
    assert.deepEqual(await controls(), baseline)
    console.log('Undo verified across the fader and all four EQ controls.')
  }
  await button('Pause').click()
} finally {
  await browser.close()
}
