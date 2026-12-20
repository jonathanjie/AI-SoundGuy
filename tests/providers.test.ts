import { describe, expect, it } from 'vitest'
import { ask, settings } from '../server/providers.mjs'
import { sendToBridge } from '../server/bridge.mjs'
import { initialChannels } from '../src/desk'
import { measure, wav } from '../src/audio/analysis'
import { encode } from '../src/agent/api'

const cfg = settings({
  LOCAL_MODEL: 'sample',
  GEMINI_MODEL: 'test-audio',
  GEMINI_API_KEY: 'test-value',
})
const command = {
  provider: 'local',
  selected: 6,
  channels: initialChannels(),
  text: 'check the vocal',
}
const signal = new AbortController().signal
const samples = Float32Array.from(
  { length: 4 * 16000 },
  (_, i) => 0.2 * Math.sin((440 * 2 * Math.PI * i) / 16000),
)
const listen = {
  metrics: measure(samples, 16000),
  audio: encode(wav(samples, 16000)),
  input: 'channel',
  levels: { 6: -23 },
}
const reply = { message: 'Trim high shelf', changes: [{ channel: 6, field: 'high', value: -1 }] }
describe('provider boundaries', () => {
  it('local requests stay on loopback and cannot include audio', async () => {
    expect(() =>
      settings({ LOCAL_MODEL: 'test', LOCAL_BASE_URL: 'https://other.example/v1' }),
    ).toThrow()
    const transport: typeof fetch = async (url, init) => {
      expect(url).toBe('http://127.0.0.1:11434/v1/chat/completions')
      expect(init?.headers).not.toHaveProperty('x-goog-api-key')
      expect(String(init?.body)).not.toContain('test-value')
      expect(init?.redirect).toBe('error')
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] })
    }
    expect(await ask(command, cfg, signal, transport)).toEqual(reply)
    await expect(ask({ ...command, listen }, cfg, signal, transport)).rejects.toThrow(
      /Choose Gemini/,
    )
  })
  it('passes a valid mono WAV only to the configured Gemini endpoint', async () => {
    let calls = 0
    const transport: typeof fetch = async (url, init) => {
      calls++
      expect(url).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/test-audio:generateContent',
      )
      expect(init?.headers).toHaveProperty('x-goog-api-key', 'test-value')
      expect(init?.redirect).toBe('error')
      const body = JSON.parse(String(init?.body))
      expect(body.contents[0].parts[1].inlineData).toEqual({
        mimeType: 'audio/wav',
        data: listen.audio,
      })
      expect(body.generationConfig.responseMimeType).toBe('application/json')
      return Response.json({
        candidates: [
          {
            content: { parts: [{ thought: true, text: 'skip' }, { text: JSON.stringify(reply) }] },
          },
        ],
      })
    }
    const q = { ...command, provider: 'gemini', listen }
    expect(await ask(q, cfg, signal, transport)).toEqual(reply)
    await expect(
      ask({ ...q, listen: { ...listen, audio: 'YQ==' } }, cfg, signal, transport),
    ).rejects.toThrow(/PCM/)
    await expect(
      ask({ ...q, url: 'https://other.example' }, cfg, signal, transport),
    ).rejects.toThrow()
    await expect(ask(q, settings({}), signal, transport)).rejects.toThrow(/not configured/)
    expect(calls).toBe(1)
  })
  it('never relays provider error bodies', async () => {
    await expect(
      ask(command, cfg, signal, async () => new Response('secret explanation', { status: 401 })),
    ).rejects.toThrow('Model request failed (401). Check the server configuration.')
    await expect(
      ask(command, cfg, signal, async () =>
        Response.json({ choices: [{ message: { content: 'not JSON' } }] }),
      ),
    ).rejects.toThrow(/invalid JSON/)
  })
  it('rejects browser commands outside read and propose before opening a socket', () => {
    const pair = { source: 'Test vocal', destination: 'Spare aux', socket: 'disabled-for-test' }
    for (const bad of [
      { action: 'approve' },
      { action: 'undo' },
      { action: 'arm' },
      { action: 'read', source: 'Main LR' },
      { action: 'propose', db: 0 },
      { action: 'propose', db: -20.5 },
    ]) {
      expect(() => sendToBridge(bad, pair)).toThrow()
    }
  })
})
it('local multimodal is explicitly separate from the text provider', async () => {
  const settingsForAudio = settings({
    LOCAL_AUDIO_MODEL: 'local-audio',
    LOCAL_AUDIO_BASE_URL: 'http://127.0.0.1:8321/v1',
  })
  const r = await ask(
    { ...command, provider: 'localAudio', listen },
    settingsForAudio,
    signal,
    async (url, init) => {
      expect(url).toBe('http://127.0.0.1:8321/v1/chat/completions')
      const { model, messages } = JSON.parse(String(init?.body))
      expect(model).toBe('local-audio')
      expect(messages[1].content[0]).toEqual({
        type: 'input_audio',
        input_audio: { data: listen.audio, format: 'wav' },
      })
      expect(messages[1].content[1].text).not.toContain('Guitar')
      expect(messages[1].content[1].text).toContain('"targetRanges":{"level":[-7,-3],"low":[-4,0]')
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] })
    },
  )
  expect(r).toEqual(reply)
  expect(() =>
    settings({ LOCAL_AUDIO_MODEL: 'test', LOCAL_AUDIO_BASE_URL: 'http://outside.example:8321/v1' }),
  ).toThrow()
})
it('Whisper dictation stays on loopback and accepts only the expected WAV', async () => {
  const { transcribe } = await import('../server/providers.mjs')
  const config = settings({ WHISPER_URL: 'http://127.0.0.1:8081/inference' })
  const { audio } = listen
  expect(() => settings({ WHISPER_URL: 'https://example.com/inference' })).toThrow()
  const result = await transcribe({ audio }, config, signal, async (url, init) => {
    expect(url).toBe(config.whisper)
    expect(init?.redirect).toBe('error')
    const form = init?.body as FormData
    expect(form.get('language')).toBe('en')
    expect((form.get('file') as File).size).toBe(128044)
    return Response.json({ text: ' mute guitar ' })
  })
  expect(result.text).toBe('mute guitar')
  await expect(transcribe({ audio }, cfg, signal)).rejects.toThrow(/disabled/)
  await expect(transcribe({ audio: 'AA==' }, config, signal)).rejects.toThrow(/mono PCM/)
})

it('rejects truncated completions even with parseable content', async () => {
  await expect(
    ask(command, cfg, signal, async () =>
      Response.json({
        choices: [{ finish_reason: 'length', message: { content: JSON.stringify(reply) } }],
      }),
    ),
  ).rejects.toThrow(/did not finish/)
  await expect(
    ask({ ...command, provider: 'gemini' }, cfg, signal, async () =>
      Response.json({
        candidates: [
          { finishReason: 'MAX_TOKENS', content: { parts: [{ text: JSON.stringify(reply) }] } },
        ],
      }),
    ),
  ).rejects.toThrow(/did not finish/)
})
