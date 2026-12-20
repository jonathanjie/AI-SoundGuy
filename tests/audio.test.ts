import { describe, it, expect } from 'vitest'
import { demoStems, LENGTH } from '../src/audio/demo'
import { advise, measure, wav, listeningClip } from '../src/audio/analysis'
import { initialChannels } from '../src/desk'
const rate = 24000
const sine = (hz: number, amplitude: number) =>
  Float32Array.from({ length: rate }, (_, i) => amplitude * Math.sin((i * hz * 2 * Math.PI) / rate))
describe('audio', () => {
  it('produces eight distinct non-clipped stems of equal length', () => {
    const { rate, tracks } = demoStems()
    expect(tracks).toHaveLength(8)
    for (const t of tracks) {
      expect(t.length).toBe(rate * LENGTH)
      const { rms, peak } = measure(t, rate)
      expect(rms).toBeGreaterThan(-42)
      expect(peak).toBeLessThan(0)
    }
    expect(new Set(tracks.map((t) => measure(t, rate).rms)).size).toBeGreaterThan(5)
  })
  it('measures PCM peak and RMS on a known sine', () => {
    const res = measure(sine(440, 0.5), rate)
    expect(res.rms).toBeCloseTo(-9, 1)
    expect(res.peak).toBeCloseTo(-6, 1)
  })
  it('suggests EQ for a dominant low tone and cuts a hot channel', () => {
    const board = initialChannels()
    expect(advise('channel', measure(sine(55, 0.14), rate), {}, board, 6).changes[0]).toMatchObject(
      { field: 'low', value: -3.5 },
    )
    expect(
      advise('channel', measure(sine(400, 0.99), rate), {}, board, 6).changes[0],
    ).toMatchObject({ field: 'level', value: -7 })
  })
  it('does not invent a signal', () => {
    const quiet = measure(new Float32Array(rate), rate)
    expect(advise('channel', quiet, {}, initialChannels(), 6).changes).toEqual([])
    expect(advise('mix', measure(sine(330, 0.3), rate), {}, initialChannels(), 6).changes).toEqual(
      [],
    )
  })
  it('targets the measured loudest active stem for a mix trim', () => {
    expect(
      advise('mix', measure(sine(330, 0.23), rate), { 1: -15, 3: -20 }, initialChannels(), 6)
        .changes[0],
    ).toMatchObject({ channel: 1, value: -7.5 })
  })
  it('encodes mono PCM16 with a correct RIFF length', () => {
    const t = sine(220, 0.5)
    const b = wav(t, rate),
      v = new DataView(b.buffer)
    expect(String.fromCharCode(...b.slice(0, 4))).toBe('RIFF')
    expect(v.getUint32(4, true)).toBe(36 + t.length * 2)
    expect(v.getUint32(24, true)).toBe(rate)
    expect(v.getUint16(22, true)).toBe(1)
    expect(v.getUint32(40, true)).toBe(t.length * 2)
  })
})

it('preserves over-range waveforms without altering the measured source', () => {
  const samples = Float32Array.from([-2, 1, 2])
  const before = measure(samples, rate)
  const { bytes, trimDb } = listeningClip(samples, rate)
  expect(trimDb).toBeCloseTo(-6.9, 1)
  const encoded = new DataView(bytes.buffer)
  expect(encoded.getInt16(44, true)).toBeCloseTo(-29490, -1)
  expect(encoded.getInt16(46, true)).toBeCloseTo(14745, -1)
  expect(encoded.getInt16(48, true)).toBeCloseTo(29490, -1)
  expect(measure(samples, rate)).toEqual(before)
  expect(before.peak).toBeCloseTo(6, 1)
  const normal = sine(200, 0.3)
  expect(listeningClip(normal, rate).bytes).toEqual(wav(normal, rate))
  expect(() => listeningClip(Float32Array.of(NaN), rate)).toThrow()
})
