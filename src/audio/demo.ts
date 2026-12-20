// An original eight-bar loop. MIDI numbers only describe pitch in this synth.
// No copyrighted recordings, bundled stems or external sample calls.
export const TEMPO = 100
export const LENGTH = (8 * 4 * 60) / TEMPO
const rate = 24000,
  beat = 60 / TEMPO,
  tau = 2 * Math.PI
export function demoStems() {
  const tracks = Array.from({ length: 8 }, () => new Float32Array(Math.round(LENGTH * rate)))
  let seed = 4138
  const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) | 0) / 2147483648
  const freq = (note: number) => 440 * 2 ** ((note - 69) / 12)
  function note(
    ch: number,
    at: number,
    len: number,
    render: (time: number, phase: number, duration: number) => number,
    pitch = 57,
  ) {
    const track = tracks[ch],
      start = Math.round(at * beat * rate),
      n = Math.round(len * beat * rate),
      w = tau * freq(pitch)
    for (let i = 0; i < n; i++) {
      const t = i / rate
      const fade = Math.min(1, i / 35, (n - i) / 180)
      track[(start + i) % track.length] += render(t, t * w, n / rate) * fade
    }
  }
  const chords = [
    [38, 57, 60, 65, 69],
    [34, 53, 57, 62, 65],
    [41, 53, 57, 60, 67],
    [36, 55, 60, 64, 67],
    [38, 57, 60, 65, 69],
    [34, 53, 57, 62, 65],
    [43, 55, 58, 62, 65],
    [36, 55, 60, 62, 67],
  ]
  const lead = [
    [69, 72, 74, 72],
    [69, 67, 65, 62],
    [65, 69, 72, 74],
    [76, 74, 72, 67],
    [69, 72, 77, 76],
    [74, 72, 69, 65],
    [67, 70, 74, 72],
    [67, 64, 62, 60],
  ]
  for (let bar = 0; bar < 8; bar++) {
    const t = bar * 4,
      [root, ...voicing] = chords[bar]
    for (const b of [0, 1.5, 2, ...(bar % 2 ? [3.5] : [])])
      note(
        0,
        t + b,
        0.85,
        (s) =>
          Math.exp(-9 * s) * Math.sin(tau * (52 * s + 1.8 * (1 - Math.exp(-75 * s)))) +
          0.15 * noise() * Math.exp(-200 * s),
      )
    for (const b of [1, 3]) {
      let previous = 0
      note(1, t + b, 0.7, (s) => {
        const n = noise(),
          snare =
            (n - 0.56 * previous) * 0.55 * Math.exp(-14 * s) +
            0.62 * Math.sin(tau * 186 * s) * Math.exp(-27 * s)
        previous = n
        return snare
      })
    }
    for (let i = 0; i < 8; i++) {
      let previous = 0
      note(1, t + i / 2, 0.27, (s) => {
        const n = noise(),
          hat = (n - previous) * Math.exp(-s * 53) * (i % 2 ? 0.12 : 0.066)
        previous = n
        return hat
      })
    }
    for (const [b, len, p] of [
      [0, 1.44, root],
      [1.5, 0.43, root + 12],
      [2, 1.2, root],
      [3.5, 0.43, root + 7],
    ]) {
      note(
        2,
        t + b,
        len,
        (s, p, d) =>
          (Math.sin(p) + 0.32 * Math.sin(2 * p) + 0.11 * Math.sin(3 * p)) *
          Math.min(1, s * 80, (d - s) * 15) *
          Math.exp(-1.3 * s),
        p,
      )
    }
    voicing.forEach((n) => {
      note(
        7,
        t,
        4.6,
        (s, p, d) =>
          0.22 * Math.min(1, s * 1.8, (d - s) * 1.7) * (Math.sin(p) + 0.55 * Math.sin(p * 1.004)),
        n,
      )
      for (const b of [0, 2.5])
        note(
          4,
          t + b,
          2.6,
          (s, p, d) =>
            0.26 *
            Math.min(1, s * 90, (d - s) * 4) *
            Math.exp(-2 * s) *
            (Math.sin(p + 1.2 * Math.sin(2 * p) * Math.exp(-6 * s)) + 0.2 * Math.sin(p * 2.001)),
          n,
        )
    })
    for (let i = 0; i < 8; i++) {
      note(
        3,
        t + i / 2 + 0.012,
        1.7,
        (s, p) =>
          Math.exp(-5.3 * s) *
          (Math.sin(p) +
            0.46 * Math.sin(2 * p + 0.3) +
            0.2 * Math.sin(3 * p) +
            0.1 * Math.sin(4 * p)) *
          (i % 2 ? 0.6 : 0.8),
        voicing[[0, 2, 1, 3, 2, 1, 3, 2][i]],
      )
    }
    lead[bar].forEach((n, i) => {
      for (const ch of [5, 6]) {
        if (ch === 6 && i === 1) continue
        note(
          ch,
          t + [0, 0.76, 1.5, 3][i] + (ch === 6 ? 0.035 : 0),
          [0.68, 0.65, 1.35, 0.72][i],
          (s, p, d) => {
            const vibrato = p + 0.17 * Math.sin(tau * 5.25 * s) * Math.min(1, s * 4)
            return (
              Math.min(1, s * 17, (d - s) * 10) *
              (Math.sin(vibrato) +
                0.29 * Math.sin(2 * vibrato) +
                0.15 * Math.sin(3 * vibrato) +
                0.1 * Math.sin(4 * vibrato)) *
              (0.82 + 0.12 * Math.sin(s * 5))
            )
          },
          ch === 5 ? n : voicing[i % 3],
        )
      }
    })
  }
  tracks.forEach((data, i) => {
    const echo = Math.round(0.75 * beat * rate)
    if (i >= 3) for (let n = echo; n < data.length; n++) data[n] += 0.13 * data[n - echo]
    let peak = 0
    for (const x of data) peak = Math.max(peak, Math.abs(x))
    const gain = [0.8, 0.8, 0.52, 0.68, 0.74, 0.43, 0.39, 0.49][i] / peak
    for (let n = 0; n < data.length; n++) data[n] *= gain * Math.min(1, (data.length - n) / 240)
  })
  return { rate, tracks }
}
