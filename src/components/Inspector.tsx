import { useEffect, useRef, useState } from 'react'
import {
  ArrowCounterClockwise,
  FileAudio,
  PencilSimple,
  Power,
  Plus,
  Minus,
} from '@phosphor-icons/react'
import { bands, clamp, dbText, pad, round, type Band, type Channel } from '../desk'
import { tint, type Shared } from './Mixer'

const xFor = (hz: number) => Math.log10(hz / 20) / 3
function Curve({ ch }: { ch: Channel }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current!
    const context = el.getContext('2d')!
    const audio = new OfflineAudioContext(1, 1, 48000)
    const filters = bands.map(({ type, key, hz }) => {
      const filter = audio.createBiquadFilter()
      filter.type = type
      filter.frequency.value = hz
      filter.Q.value = 1
      filter.gain.value = ch.bypass ? 0 : ch[key]
      return filter
    })
    function draw() {
      const width = el.clientWidth,
        height = el.clientHeight
      if (!width || !height) return
      const dpr = window.devicePixelRatio
      el.width = width * dpr
      el.height = height * dpr
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      const w = width - 20,
        h = height - 23,
        x = (hz: number) => Math.round(xFor(hz) * w) + 10.5,
        y = (db: number) => Math.round(h * (0.5 - db / 24)) + 3.5
      context.font = '10px "IBM Plex Mono", monospace'
      context.fillStyle = '#89949e'
      for (const freq of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
        context.strokeStyle = '#293138'
        context.beginPath()
        context.moveTo(x(freq), 0)
        context.lineTo(x(freq), h + 4)
        context.stroke()
        if (width < 390 && [50, 200, 2000, 10000].includes(freq)) continue
        const label = freq < 1000 ? String(freq) : freq / 1000 + 'k'
        context.textAlign = 'center'
        context.fillText(label, clamp(x(freq), 12, width - 12), height - 5)
      }
      for (const db of [-9, -6, -3, 0, 3, 6, 9]) {
        context.strokeStyle = db === 0 ? '#48555f' : '#282e34'
        context.beginPath()
        context.moveTo(0, y(db))
        context.lineTo(width, y(db))
        context.stroke()
      }
      const freqs = Float32Array.from({ length: w + 1 }, (_, i) => 20 * 10 ** ((3 * i) / w))
      const mag = new Float32Array(w + 1),
        phase = new Float32Array(w + 1),
        sum = new Float32Array(w + 1)
      for (const filter of filters) {
        filter.getFrequencyResponse(freqs, mag, phase)
        for (let i = 0; i <= w; i++) sum[i] += 20 * Math.log10(mag[i])
      }
      context.strokeStyle = ch.bypass ? '#a7a7a7' : ch.color
      context.beginPath()
      sum.forEach((v, i) => context.lineTo(i + 10, h * (0.5 - v / 24) + 3.5))
      context.lineWidth = 2
      context.stroke()
      context.lineTo(w + 10, y(0))
      context.lineTo(10, y(0))
      context.closePath()
      context.fillStyle = ch.color + '26'
      context.fill()
      for (const band of bands) {
        context.beginPath()
        context.arc(x(band.hz), y(sum[Math.round(xFor(band.hz) * w)]), 4.5, 0, Math.PI * 2)
        context.fillStyle = ch.bypass ? '#a7a7a7' : ch.color
        context.fill()
        context.strokeStyle = '#12161a'
        context.stroke()
      }
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ch])
  return (
    <canvas
      ref={canvas}
      className="curve"
      aria-label={ch.name + ' EQ frequency response'}
      aria-hidden="true"
    />
  )
}
export function Inspector({ desk, state, load }: Shared & { load: () => void }) {
  const ch = state.board[state.selected - 1]
  const [rename, setRename] = useState(false)
  const change = (field: Band | 'level', value: number, group?: string) =>
    desk.change([{ channel: ch.id, field, value }], 'desk', group)
  const bump = (value: number) => change('level', round(clamp(ch.level + value, -60, 6)))
  return (
    <section className="inspector" style={tint(ch.color)} aria-label="Channel inspector">
      <div className="channel-id">
        <label>CHANNEL {pad(ch.id)}</label>
        {rename ? (
          <input
            aria-label="Channel name"
            autoFocus
            maxLength={32}
            defaultValue={ch.name}
            onBlur={(e) => {
              desk.rename(ch.id, e.target.value)
              setRename(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = ch.name
                e.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button className="bare rename" onClick={() => setRename(true)} title="Rename channel">
            <strong>{ch.name}</strong>
            <PencilSimple />
          </button>
        )}
        <button className="file-source" onClick={load} title="Replace this stem">
          <FileAudio />
          <span>{state.sourceNames[ch.id] || 'Load audio'}</span>
        </button>
        <div className="nudge">
          <button aria-label="Lower by 0.5 dB" onClick={() => bump(-0.5)}>
            <Minus />
          </button>
          <input
            key={ch.level}
            aria-label="Selected level in dB"
            type="number"
            min={-60}
            max={6}
            step=".1"
            defaultValue={ch.level.toFixed(1)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = String(ch.level)
                e.currentTarget.blur()
              }
            }}
            onBlur={(e) => {
              const n = e.target.valueAsNumber
              if (Number.isFinite(n)) change('level', round(clamp(n, -60, 6)))
              e.target.value = desk.get().board[ch.id - 1].level.toFixed(1)
            }}
          />
          <small>dB</small>
          <button aria-label="Raise by 0.5 dB" onClick={() => bump(0.5)}>
            <Plus />
          </button>
        </div>
      </div>
      <div className="equalizer">
        <div className="eq-head">
          <button
            className="bare"
            onClick={() =>
              desk.change([{ channel: ch.id, field: 'bypass', value: !ch.bypass }], 'desk')
            }
            aria-label="Equalizer enabled"
            aria-pressed={!ch.bypass}
          >
            <Power weight="bold" />
          </button>
          <h2>Equalizer</h2>
          <span>{ch.bypass ? 'Bypassed' : '4 bands'}</span>
          <button
            className="bare reset"
            onClick={() =>
              desk.change(
                bands.map((b) => ({ channel: ch.id, field: b.key, value: 0 })),
                'desk',
              )
            }
          >
            <ArrowCounterClockwise />
            Reset EQ
          </button>
        </div>
        <div className="eq-body">
          <Curve ch={ch} />
          <div className="bands">
            {bands.map(({ key, label, text }) => (
              <label key={key}>
                <span>
                  {label} <small>{text}</small>
                </span>
                <output>{dbText(ch[key])} dB</output>
                <input
                  aria-label={label + ' EQ'}
                  type="range"
                  min={-9}
                  max={9}
                  step={0.1}
                  value={ch[key]}
                  disabled={ch.bypass}
                  onPointerDown={() => desk.begin()}
                  onKeyDown={(e) => {
                    desk.begin()
                    if (
                      !e.shiftKey &&
                      ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(e.key)
                    ) {
                      e.preventDefault()
                      const delta = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.5 : 0.5
                      change(key, round(clamp(ch[key] + delta, -9, 9)))
                    }
                  }}
                  onDoubleClick={() => {
                    desk.begin()
                    change(key, 0)
                  }}
                  onChange={(e) => change(key, +e.target.value, ch.id + key)}
                />
              </label>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
