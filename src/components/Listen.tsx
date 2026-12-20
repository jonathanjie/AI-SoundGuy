import { Ear, Square, ArrowCounterClockwise } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { listen, validateTarget, type Analyzer, type Configuration } from '../agent/api'
import { measure, type Input, type Metrics } from '../audio/analysis'
import { audible, describe, type Operation } from '../desk'
import type { Shared } from './Mixer'
import { CLIP_SECONDS } from '../audio/engine'
export function Listen({
  desk,
  state,
  config,
  onActive,
  visible,
}: Shared & { config: Configuration; onActive: (b: boolean) => void; visible: boolean }) {
  const [input, setInput] = useState<Input>('mix')
  const [device, setDevice] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [analyzer, setAnalyzer] = useState<Analyzer>('signal')
  const cloud = analyzer === 'gemini'
  const [auto, setAuto] = useState(false)
  const [status, setStatus] = useState('')
  const [metrics, setMetrics] = useState<Metrics>()
  const [note, setNote] = useState('')
  const [edits, setEdits] = useState<string[]>([])
  const [suggestion, setSuggestion] = useState<{ op: Operation; version: number }>()
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const busy = !!status
  const ch = state.board[state.selected - 1]
  const available =
    Boolean(state.sourceNames[ch.id]) &&
    audible(
      ch,
      state.board.some((c) => c.solo),
    )
  const invalid = input !== 'mix' && !available
  function refreshDevices() {
    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((list) => setDevices(list.filter((i) => i.kind === 'audioinput' && i.deviceId)))
      .catch(() => {})
  }
  function clear() {
    setSuggestion(undefined)
    setNote('')
    setError('')
    setMetrics(undefined)
    setEdits([])
  }
  function stop() {
    controller.current?.abort()
    controller.current = null
    setStatus('')
    onActive(false)
  }
  useEffect(() => {
    if (!visible) {
      stop()
      setAnalyzer('signal')
      setAuto(false)
    }
  }, [visible])
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) {
        stop()
        setAnalyzer('signal')
        setAuto(false)
      }
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      controller.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (input === 'mic') refreshDevices()
  }, [input])
  useEffect(() => {
    if (input !== 'mic' && !state.playing && controller.current) {
      stop()
      setNote('Playback paused. Listening stopped.')
    }
  }, [state.playing, input])
  async function run() {
    if (busy) return
    const abort = new AbortController()
    controller.current = abort
    const { signal } = abort
    clear()
    setStatus('Preparing audio…')
    onActive(true)
    try {
      if (input !== 'mic' && !desk.get().playing) await desk.play()
      if (input === 'mic' && desk.get().playing) desk.pause()
      signal.throwIfAborted()
      const passes = auto ? 3 : 1
      for (let pass = 1; pass <= passes; pass++) {
        const before = desk.get()
        if (before.selected !== state.selected)
          throw new Error('Selected channel changed. Start a fresh pass.')
        setStatus('Listening · ' + CLIP_SECONDS + 's' + (auto ? ' · ' + pass + '/3' : ''))
        const recording = await desk.engine.capture(input, before.selected, signal, device)
        signal.throwIfAborted()
        if (input === 'mic') refreshDevices()
        const measured = measure(recording.samples, recording.sampleRate)
        setMetrics(measured)
        if (before.version !== desk.get().version)
          throw new Error('The desk changed. I discarded this sample.')
        setStatus(cloud ? 'Asking Gemini…' : 'Analyzing…')
        const reply = await listen(
          input,
          analyzer,
          recording,
          measured,
          before.board,
          before.selected,
          signal,
        )
        signal.throwIfAborted()
        if (before.version !== desk.get().version)
          throw new Error('The desk changed. I discarded this result.')
        validateTarget(reply.changes, input, before.selected, recording.levels)
        desk.plan(reply.changes, 'listen')
        const op = reply.changes[0]
        setNote(reply.message)
        if (!op || before.board[op.channel - 1][op.field] === op.value) break
        if (auto) {
          const summary = desk.change(reply.changes, 'listen')
          setEdits((old) => [...old, summary])
        } else setSuggestion({ op, version: before.version })
      }
    } catch (e) {
      if (!signal.aborted)
        setError(e instanceof Error ? e.message : 'Could not sample this source.')
    } finally {
      if (controller.current === abort) stop()
    }
  }
  function apply() {
    if (!suggestion || suggestion.version !== desk.get().version) return
    const edit = desk.change([suggestion.op], 'listen')
    setEdits([edit])
    setSuggestion(undefined)
  }
  return (
    <>
      <h2>Listen & mix</h2>
      <p>Analyze a {CLIP_SECONDS}-second clip and fine-tune the virtual mix.</p>
      <fieldset disabled={busy}>
        <label>
          Audio source
          <select
            value={input}
            onChange={(e) => {
              setInput(e.target.value as Input)
              clear()
              setAuto(false)
            }}
          >
            <option value="mix">Mix bus · all audible stems</option>
            <option value="channel">Selected · {ch.name}</option>
            <option value="mic">Mic / line-in → {ch.name}</option>
          </select>
        </label>
        {input === 'mic' && (
          <>
            <label>
              Input device
              <select value={device} onChange={(e) => setDevice(e.target.value)}>
                <option value="">System default</option>
                {devices
                  .filter((d) => d.deviceId !== 'default')
                  .map((d, i) => (
                    <option value={d.deviceId} key={d.deviceId}>
                      {d.label || 'Input ' + (i + 1)}
                    </option>
                  ))}
              </select>
            </label>
            <p>
              Use an isolated reference for {ch.name}. Playback pauses. The mic is never monitored.
            </p>
          </>
        )}
        <label>
          Analyzer
          <select
            value={analyzer}
            onChange={(e) => {
              setAnalyzer(e.target.value as Analyzer)
              clear()
            }}
          >
            <option value="signal">Local · signal analysis</option>
            <option value="localAudio" disabled={!config.localAudio}>
              Local audio model · {config.localAudio || 'not configured'}
            </option>
            <option value="gemini" disabled={!config.gemini}>
              Gemini audio{config.gemini ? '' : ' · not configured'}
            </option>
          </select>
        </label>
        {cloud ? (
          <p className="warning">
            Starting sends each clip, channel names and settings to Google. Use audio you’re
            authorized to share. API usage may cost money.
          </p>
        ) : (
          <p>
            {analyzer === 'localAudio'
              ? 'Sends audio and control settings to your configured loopback model.'
              : input === 'mix'
                ? 'Checks headroom and relative channel levels locally.'
                : 'Checks peaks, average level and broad EQ balance locally.'}
          </p>
        )}
        {input !== 'mic' && (
          <label className="check">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                setAuto(e.target.checked)
                clear()
              }}
            />
            Auto-adjust virtual faders & EQ
          </label>
        )}
        <p>
          {auto
            ? 'Up to 3 passes, one change of at most 2 dB each. Leave this tab to stop.'
            : 'Review one suggested change before applying it.'}
        </p>
      </fieldset>
      {invalid && <p className="warning">Select a loaded, audible channel first.</p>}
      {busy ? (
        <button className="stop primary full" onClick={stop}>
          <Square weight="fill" />
          Stop · {status}
        </button>
      ) : (
        <button className="primary full" disabled={invalid} onClick={() => void run()}>
          <Ear weight="bold" />
          {cloud
            ? auto
              ? 'Send up to 3 clips'
              : 'Send to Gemini'
            : auto
              ? 'Start auto-mix'
              : 'Analyze once'}
        </button>
      )}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {metrics && (
        <div className="analysis">
          <div className="stats">
            <div>
              <small>Peak · dBFS</small>
              <strong className={metrics.peak >= 0 ? 'overload' : ''}>
                {metrics.peak.toFixed(1)}
              </strong>
            </div>
            <div>
              <small>RMS · dBFS</small>
              <strong>{metrics.rms.toFixed(1)}</strong>
            </div>
          </div>
          <div className="distribution">
            {Object.values(metrics.bands).map((n, i) => (
              <div key={i}>
                <strong>{n}%</strong>
                <meter min={0} max={100} value={n} />
                <small>{['Low', 'Lo mid', 'Hi mid', 'High'][i]}</small>
              </div>
            ))}
          </div>
        </div>
      )}
      {note && (
        <p className="note" aria-live="polite">
          {note}
        </p>
      )}
      {suggestion &&
        (suggestion.version === state.version ? (
          <div className="proposal">
            <strong>{describe(state.board[suggestion.op.channel - 1], suggestion.op)}</strong>
            <button className="primary full" onClick={apply}>
              Apply to virtual desk
            </button>
            <button className="quiet full" onClick={() => setSuggestion(undefined)}>
              Dismiss
            </button>
          </div>
        ) : (
          <p>Desk changed. Run a new analysis.</p>
        ))}
      {edits.map((s, i) => (
        <p key={i} className="detail">
          {s}
        </p>
      ))}
      {edits.length > 0 && !busy && state.events[0]?.source === 'Listen' && (
        <button
          className="quiet full"
          onClick={() => {
            desk.undo()
            setEdits((old) => old.slice(0, -1))
          }}
        >
          <ArrowCounterClockwise />
          Undo last move
        </button>
      )}
    </>
  )
}
