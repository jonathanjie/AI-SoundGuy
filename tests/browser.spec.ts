import { expect, test, type Page } from '@playwright/test'
import { wav } from '../src/audio/analysis'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const slider = (p: Page, name: string) => p.getByRole('slider', { name, exact: true })
const level = (p: Page, id: number) => p.locator('[data-channel="' + id + '"] .readout')
async function setup(p: Page) {
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await p.goto('/')
  await expect(button(p, 'Play')).toBeVisible()
  return errors
}
async function send(p: Page, text: string) {
  const box = p.getByRole('textbox', { name: 'Message SoundGuy' })
  await box.fill(text)
  await box.press('Enter')
}
async function setDb(p: Page, db: number) {
  const field = p.getByRole('spinbutton', { name: 'Selected level in dB' })
  await field.fill(String(db))
  await field.press('Enter')
}
test('conversation, undo, mute, solo, activity and precise adjustment', async ({ page: p }) => {
  const errors = await setup(p)
  await button(p, 'Lower lead vocal by 2 dB').click()
  await expect(level(p, 6)).toContainText('-7.0')
  await button(p, 'Undo').click()
  await expect(level(p, 6)).toContainText('-5.0')
  await button(p, 'Redo').click()
  await expect(level(p, 6)).toContainText('-7.0')
  await send(p, 'Mute the guitar')
  await expect(button(p, 'Mute Guitar')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'Solo Bass').click()
  await button(p, 'Clear solos').click()
  await expect(button(p, 'Solo Bass')).toHaveAttribute('aria-pressed', 'false')
  await button(p, 'Activity').click()
  await expect(p.locator('.event').first()).toContainText('Bass')
  await button(p, 'Select Lead vocal').click()
  await setDb(p, -13)
  await expect(level(p, 6)).toContainText('-13.0')
  await button(p, 'Chat').click()
  await send(p, 'Read the lead vocal')
  await expect(p.locator('.assistant .bubble').last()).toContainText('-13.0')
  await button(p, '09–16').click()
  await expect(button(p, 'Select Piano')).toBeVisible()
  await button(p, '17–24').click()
  await expect(button(p, 'Select Spare')).toBeVisible()
  expect(errors).toEqual([])
})
test('a pointer drag is a single reversible gesture and EQ alters the response graph', async ({
  page: p,
}) => {
  const errors = await setup(p)
  const f = slider(p, 'Lead vocal fader')
  const box = (await f.boundingBox())!
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.33)
  await p.mouse.down()
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.77, { steps: 12 })
  await p.mouse.up()
  await expect(level(p, 6)).not.toContainText('-5.0')
  await button(p, 'Undo').click()
  await expect(level(p, 6)).toContainText('-5.0')
  await expect(button(p, 'Undo')).toBeDisabled()
  await f.press('ArrowUp')
  await expect(level(p, 6)).toContainText('-4.0')
  const graph = () => p.locator('.curve').evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const before = await graph()
  await slider(p, 'Low EQ').press('ArrowRight')
  await expect(slider(p, 'Low EQ')).toHaveValue('-1.5')
  await slider(p, 'Low EQ').press('Shift+ArrowLeft')
  await expect(slider(p, 'Low EQ')).toHaveValue('-1.6')
  await expect.poll(graph).not.toEqual(before)
  await button(p, 'Equalizer enabled').click()
  await expect(slider(p, 'Low EQ')).toBeDisabled()
  await button(p, 'Equalizer enabled').click()
  await button(p, 'Reset EQ').click()
  await expect(slider(p, 'Low EQ')).toHaveValue('0')
  await slider(p, 'Guitar pan').press('ArrowRight')
  await expect(slider(p, 'Guitar pan')).toHaveValue('-33')
  expect(errors).toEqual([])
})
test('voice transcription is editable, never auto-submitted', async ({ page: p }) => {
  await p.addInitScript(() => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult!: (e: unknown) => void
        onend!: () => void
        start() {
          setTimeout(() => {
            this.onresult({ results: [[{ transcript: 'Mute the bass' }]] })
            this.onend()
          }, 40)
        }
        abort() {}
        stop() {}
      },
    })
  })
  const errors = await setup(p)
  await button(p, 'Voice command').click()
  await button(p, 'Start dictation').click()
  await expect(p.getByRole('textbox', { name: 'Message SoundGuy' })).toHaveValue('Mute the bass')
  await expect(button(p, 'Mute Bass')).toHaveAttribute('aria-pressed', 'false')
  await button(p, 'Send message').click()
  await expect(button(p, 'Mute Bass')).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
})
test('local file plays through EQ, measured suggestion applies with undo and no provider traffic', async ({
  page: p,
}) => {
  const requests: string[] = []
  p.on('request', (r) => {
    if (r.method() === 'POST') requests.push(r.url())
  })
  const errors = await setup(p)
  const rate = 24000
  const tone = Float32Array.from(
    { length: rate },
    (_, i) => 0.8 * Math.sin((2 * Math.PI * 55 * i) / rate),
  )
  await button(p, 'Load stems').click()
  const chooser = p.waitForEvent('filechooser')
  await button(p, 'Choose files').click()
  await (
    await chooser
  ).setFiles({ name: 'Test bass.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav(tone, rate)) })
  await expect(button(p, 'Select Test bass')).toBeVisible()
  await button(p, 'Listen and mix').click()
  await p.getByLabel('Audio source').selectOption('channel')
  await button(p, 'Analyze once').click()
  await expect(button(p, 'Apply to virtual desk')).toBeVisible({ timeout: 12000 })
  const rms = async () => Number(await p.locator('.stats strong').last().innerText())
  const before = await rms()
  expect(before).toBeLessThan(-15)
  expect(before).toBeGreaterThan(-21)
  await button(p, 'Apply to virtual desk').click()
  await expect(slider(p, 'Low EQ')).toHaveValue('-1.5')
  await button(p, 'Analyze once').click()
  await expect(button(p, 'Apply to virtual desk')).toBeVisible({ timeout: 12000 })
  expect(await rms()).toBeLessThan(before - 0.5)
  await button(p, 'Undo').click()
  await expect(slider(p, 'Low EQ')).toHaveValue('0')
  await expect(p.getByText('Desk changed. Run a new analysis.')).toBeVisible()
  await button(p, 'Pause').click()
  expect(requests).toEqual([])
  expect(errors).toEqual([])
})
test('a louder stem triggers bounded automatic changes, then stops after three passes', async ({
  page: p,
}) => {
  const errors = await setup(p)
  await button(p, 'Select Bass').click()
  await setDb(p, 5)
  await button(p, 'Listen and mix').click()
  await p.getByLabel('Auto-adjust virtual faders & EQ').check()
  await button(p, 'Start auto-mix').click()
  await expect(button(p, 'Undo last move')).toBeVisible({ timeout: 20000 })
  const events = await p.locator('.listen .detail').count()
  expect(events).toBeGreaterThan(0)
  expect(events).toBeLessThanOrEqual(3)
  const result = parseFloat(await level(p, 3).innerText())
  expect(result).toBeGreaterThanOrEqual(-1)
  expect(result).toBeLessThan(5)
  await button(p, 'Undo last move').click()
  expect(parseFloat(await level(p, 3).innerText())).toBeGreaterThan(result)
  expect(errors).toEqual([])
})
test('stop prevents automatic edits, including on the microphone path', async ({ page: p }) => {
  const errors = await setup(p)
  await button(p, 'Listen and mix').click()
  await p.getByLabel('Auto-adjust virtual faders & EQ').check()
  await button(p, 'Start auto-mix').click()
  await p.waitForTimeout(700)
  await button(p, 'Chat').click()
  await expect(button(p, 'Undo')).toBeDisabled()
  await button(p, 'Listen').click()
  await p.getByLabel('Audio source').selectOption('mic')
  await button(p, 'Analyze once').click()
  await expect(p.getByText('Peak · dBFS')).toBeVisible({ timeout: 13000 })
  await expect(button(p, 'Play')).toBeVisible()
  await expect(button(p, 'Undo')).toBeDisabled()
  expect(errors).toEqual([])
})
test('rejects stale delayed plan and operator-only endpoint access', async ({ page: p }) => {
  await p.route('**/api/config', (r) =>
    r.fulfill({ json: { local: 'test', gemini: null, bridge: null } }),
  )
  let release!: () => void
  const waiting = new Promise<void>((resolve) => (release = resolve))
  await p.route('**/api/agent', async (r) => {
    await waiting
    await r.fulfill({
      json: { message: 'Trim', changes: [{ channel: 6, field: 'level', value: -7 }] },
    })
  })
  const errors = await setup(p)
  await button(p, 'Settings').click()
  await p.getByLabel('Provider').selectOption('local')
  await button(p, 'Use assistant').click()
  await send(p, 'Please take the vocal down two dB.')
  await expect(button(p, 'Stop model')).toBeVisible()
  await button(p, 'Mute Kick').click()
  release()
  await expect(p.getByText(/discarded the reply/)).toBeVisible()
  await expect(level(p, 6)).toContainText('-5.0')
  const cross = await p.request.post('/api/sq', {
    data: { action: 'approve' },
    headers: { Origin: 'https://unrelated.example' },
  })
  expect(cross.status()).toBe(403)
  const local = await p.request.post('/api/sq', {
    data: { action: 'approve' },
    headers: { Origin: 'http://127.0.0.1:4397' },
  })
  expect(local.ok()).toBe(false)
  expect(errors).toEqual([])
})
test('small screens retain access to channels, assistant and all four EQ controls', async ({
  page: p,
}) => {
  const errors = await setup(p)
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
    [1024, 820],
    [390, 844],
    [320, 640],
  ]) {
    await p.setViewportSize({ width, height })
    const bounds = await p.locator('.inspector').evaluate((el) => ({
      bottom: el.getBoundingClientRect().bottom,
      eq: el.querySelector('.bands')!.getBoundingClientRect().bottom,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }))
    expect(bounds.overflow).toEqual(0)
    expect(bounds.eq).toBeLessThanOrEqual(bounds.bottom)
    if (width <= 1040) {
      await button(p, 'Open assistant').click()
      await expect(button(p, 'Chat')).toBeVisible()
      await button(p, 'Close assistant').click()
    }
  }
  expect(errors).toEqual([])
})

test('language-model edits are reviewed and are discarded on a manual move', async ({
  page: p,
}) => {
  await p.route('**/api/config', (r) =>
    r.fulfill({ json: { local: 'test', gemini: null, bridge: null } }),
  )
  await p.route('**/api/agent', (r) =>
    r.fulfill({
      json: { message: 'Vocal trim', changes: [{ channel: 6, field: 'level', value: -7 }] },
    }),
  )
  const errors = await setup(p)
  await button(p, 'Settings').click()
  await p.getByLabel('Provider').selectOption('local')
  await button(p, 'Use assistant').click()
  await send(p, 'Bring the lead down')
  await expect(button(p, 'Apply to virtual desk')).toBeVisible()
  await expect(level(p, 6)).toContainText('-5.0')
  await button(p, 'Mute Kick').click()
  await expect(button(p, 'Apply to virtual desk')).toBeHidden()
  await send(p, 'Bring the lead down by two')
  await button(p, 'Apply to virtual desk').click()
  await expect(level(p, 6)).toContainText('-7.0')
  await button(p, 'Undo').click()
  await send(p, 'Where is the vocal?')
  await expect(p.getByText(/discarded an edit/)).toBeVisible()
  await expect(level(p, 6)).toContainText('-5.0')
  expect(errors).toEqual([])
})
test('cloud audio requires explicit choice, then validates the target on return', async ({
  page: p,
}) => {
  await p.route('**/api/config', (r) =>
    r.fulfill({ json: { local: null, gemini: 'mock', bridge: null } }),
  )
  let calls = 0
  await p.route('**/api/agent', (r) => {
    calls++
    const input = r.request().postDataJSON()
    expect(input.provider).toBe('gemini')
    expect(Buffer.from(input.listen.audio, 'base64').subarray(0, 4).toString()).toBe('RIFF')
    return r.fulfill({
      json: { message: 'A high shelf', changes: [{ channel: 2, field: 'high', value: 1 }] },
    })
  })
  const errors = await setup(p)
  await button(p, 'Listen and mix').click()
  await p.getByLabel('Audio source').selectOption('channel')
  expect(calls).toBe(0)
  await p.getByLabel('Analyzer').selectOption('gemini')
  await expect(p.getByText(/Starting sends each clip/)).toBeVisible()
  expect(calls).toBe(0)
  await button(p, 'Send to Gemini').click()
  await expect(p.getByText(/different or silent channel/)).toBeVisible({ timeout: 12000 })
  await expect(button(p, 'Undo')).toBeDisabled()
  await button(p, 'Chat').click()
  await button(p, 'Listen').click()
  await expect(p.getByLabel('Analyzer')).toHaveValue('signal')
  expect(calls).toBe(1)
  expect(errors).toEqual([])
})
test('overview keeps all 24 channels, monitor and activity synchronized with the bank view', async ({
  page: p,
}) => {
  const errors = await setup(p)
  await button(p, '24-channel overview').click()
  await expect(p.locator('[data-channel]')).toHaveCount(24)
  await button(p, 'Mute Guest').click()
  await expect(p.getByRole('region', { name: 'Live activity' })).toContainText(
    'Guest · mute off → on',
  )
  await button(p, 'Select Guest').click()
  await expect(button(p, '17–24')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(p, 'Mute Guest')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.equalizer')).toBeVisible()
  expect(errors).toEqual([])
})

test('covering the conversation cancels voice capture and drops a late transcript', async ({
  page: p,
}) => {
  await p.addInitScript(() => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult!: (e: unknown) => void
        start() {}
        abort() {
          document.documentElement.dataset.canceled = 'true'
          this.onresult({ results: [[{ transcript: 'Mute guitar' }]] })
        }
      },
    })
  })
  const errors = await setup(p)
  await button(p, 'Voice command').click()
  await button(p, 'Start dictation').click()
  await expect(button(p, 'Stop dictation')).toBeVisible()
  await button(p, 'Load stems').click()
  await expect(p.locator('html')).toHaveAttribute('data-canceled', 'true')
  await button(p, 'Close').click()
  await expect(p.locator('textarea')).toHaveValue('')
  await expect(button(p, 'Voice command')).toBeVisible()
  expect(errors).toEqual([])
})
