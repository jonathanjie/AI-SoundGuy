import {
  decibels,
  round,
  type Band,
  type Channel,
  type Reply,
  clamp,
  EQ_KEYS,
  LIMITS,
} from '../desk'
export type Input = 'channel' | 'mix' | 'mic'
export interface Snapshot {
  samples: Float32Array
  sampleRate: number
  levels: Record<number, number>
}
export interface Metrics {
  rms: number
  peak: number
  bands: Record<Band, number>
}
export function measure(data: Float32Array, rate: number): Metrics {
  // Broad-band energy share using one-pole filters. These are heuristics,
  // not LUFS, true peak or a calibrated room response.
  const [a, b, c] = [160, 700, 3500].map((f) => 1 - Math.exp((-2 * Math.PI * f) / rate))
  let lo = 0,
    mid = 0,
    hi = 0,
    total = 0,
    peak = 0
  const energies = [0, 0, 0, 0]
  for (const x of data) {
    total += x * x
    peak = Math.max(peak, Math.abs(x))
    lo += a * (x - lo)
    mid += b * (x - mid)
    hi += c * (x - hi)
    energies[0] += lo * lo
    energies[1] += (mid - lo) ** 2
    energies[2] += (hi - mid) ** 2
    energies[3] += (x - hi) ** 2
  }
  const sum = energies.reduce((a, b) => a + b, 0) || 1
  const bands = Object.fromEntries(
    EQ_KEYS.map((k, i) => [k, Math.round((100 * energies[i]) / sum)]),
  ) as Record<Band, number>
  return {
    rms: round(decibels(Math.sqrt(total / Math.max(1, data.length)))),
    peak: round(decibels(peak)),
    bands,
  }
}
export function advise(
  input: Input,
  metrics: Metrics,
  levels: Record<number, number>,
  board: Channel[],
  selected: number,
): Reply {
  const { rms, peak, bands } = metrics
  if (rms < -60)
    return {
      message: 'Too little signal to assess. Check the source and play a louder section.',
      changes: [],
    }
  const active = Object.entries(levels)
    .filter(([, v]) => v > -60)
    .sort((a, b) => b[1] - a[1])
  const ch = board[(input === 'mix' ? Number(active[0]?.[0]) : selected) - 1]
  if (!ch) return { message: 'No active stems to adjust.', changes: [] }
  const move = (field: 'level' | Band, n: number, message: string): Reply => {
    const value = round(clamp(ch[field] + n, ...LIMITS[field]))
    return { message, changes: value === ch[field] ? [] : [{ channel: ch.id, field, value }] }
  }
  if (input === 'mix') {
    if (peak > -2 || rms > -13)
      return move(
        'level',
        -2,
        'The mix is close to full scale. Ease the strongest channel for more headroom.',
      )
    if (active.length > 1 && active[0][1] - active[1][1] >= 3)
      return move(
        'level',
        -1.5,
        'One channel is at least 3 dB above the next. Try a small trim and compare the balance.',
      )
    if (rms < -29 && active.length > 0)
      return move('level', 1, 'This section is quiet. Try lifting the strongest stem by 1 dB.')
    return {
      message: 'The mix has headroom and no obvious level outlier. I’d leave it here.',
      changes: [],
    }
  }
  if (peak > -2 || rms > -12)
    return move('level', -2, 'The signal is hot. Lower the channel for more headroom.')
  if (!ch.bypass) {
    if (bands.low > 60)
      return move('low', -1.5, 'Low frequencies dominate this sample. Try a gentle shelf cut.')
    if (bands.lowMid > 54)
      return move(
        'lowMid',
        -1,
        'Most of the energy sits in the low mids. A small cut may clear some space.',
      )
    if (bands.high > 28)
      return move('high', -1.5, 'The top end is prominent. Try softening the high shelf.')
    if (bands.highMid > 60)
      return move('highMid', -1, 'The presence band is prominent. Try a small cut.')
  }
  if (rms < -28 && peak < -9 && input !== 'mic')
    return move('level', 1.5, 'This stem is quiet with room above its peaks. Try a small lift.')
  return {
    message: 'No obvious peak or broad tonal imbalance in this sample. No change suggested.',
    changes: [],
  }
}
export function wav(samples: Float32Array, rate: number) {
  const out = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(out.buffer)
  const ascii = (at: number, text: string) => out.set(new TextEncoder().encode(text), at)
  ascii(0, 'RIFF')
  view.setUint32(4, out.length - 8, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((x, i) => view.setInt16(44 + i * 2, Math.round(clamp(x, -1, 1) * 32767), true))
  return out
}

// The Web Audio graph uses floating point and can exceed full scale. Preserve
// waveform shape in the PCM16 model input. The desk and measured dBFS stay put.
export function listeningClip(samples: Float32Array, rate: number) {
  let peak = 0
  for (const x of samples) peak = Math.max(peak, Math.abs(x))
  if (!Number.isFinite(peak)) throw new Error('Invalid audio sample.')
  if (peak <= 1) return { bytes: wav(samples, rate), trimDb: 0 }
  const gain = 0.9 / peak
  return {
    bytes: wav(
      samples.map((x) => x * gain),
      rate,
    ),
    trimDb: round(20 * Math.log10(gain)),
  }
}

// Use the browser resampler for whisper.cpp's mono 16 kHz WAV input.
export async function voiceClip(snapshot: Snapshot) {
  const frames = Math.round((snapshot.samples.length * 16000) / snapshot.sampleRate)
  const context = new OfflineAudioContext(1, frames, 16000)
  const input = context.createBuffer(1, snapshot.samples.length, snapshot.sampleRate)
  input.copyToChannel(new Float32Array(snapshot.samples), 0)
  const source = context.createBufferSource()
  source.buffer = input
  source.connect(context.destination)
  source.start()
  const audio = await context.startRendering()
  return wav(audio.getChannelData(0), 16000)
}
