import { useEffect, useRef, type CSSProperties } from 'react'
import {
  SpeakerHigh,
  SpeakerSlash,
  Ear,
  MusicNotesPlus,
  ArrowCounterClockwise,
  Pause,
  Play,
  SkipBack,
  Waveform,
  GearSix,
  ArrowClockwise,
  List,
  Headphones,
  FadersHorizontal,
  SquaresFour,
} from '@phosphor-icons/react'
import {
  clamp,
  clock,
  dbAt,
  faderText,
  pad,
  panText,
  position,
  round,
  ticks,
  type Channel,
} from '../desk'
import type { Session, State } from '../session'

export type Shared = { desk: Session; state: State }
export const tint = (color: string) => ({ '--tint': color }) as CSSProperties

export function Header({
  desk,
  state,
  settings,
  menu,
  toggle,
  reset,
}: Shared & { settings: () => void; menu: () => void; toggle: () => void; reset: () => void }) {
  const range = useRef<HTMLInputElement>(null)
  const time = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const show = () => {
      const t = desk.engine.current()
      if (range.current) range.current.value = String(t)
      if (time.current) time.current.textContent = clock(t)
    }
    show()
    const interval = window.setInterval(show, 150)
    return () => clearInterval(interval)
  }, [desk])
  return (
    <header className="top">
      <button
        className="icon menu"
        onClick={menu}
        title="Open assistant"
        aria-label="Open assistant"
      >
        <List />
      </button>
      <div className="brand">
        <Waveform weight="bold" size={30} />
        <span>SoundGuy</span>
        <b>AI</b>
      </div>
      <button className="scene bare" onClick={reset} title="Rehearsal options">
        <span>{state.title}</span>
        <span className="scene-meta">
          {state.title === 'Sunday rehearsal' ? '8-bar demo' : 'Local files'}
        </span>
      </button>
      <div className="transport">
        <button
          title="Return to start"
          aria-label="Return to start"
          className="icon"
          onClick={() => desk.seek(0)}
        >
          <SkipBack weight="fill" />
        </button>
        <button
          className="play"
          aria-label={state.playing ? 'Pause' : 'Play'}
          title="Play / pause (Space)"
          onClick={toggle}
        >
          {state.playing ? <Pause weight="fill" /> : <Play weight="fill" />}
        </button>
        <span ref={time} className="time">
          00:00
        </span>
        <input
          ref={range}
          className="seek"
          type="range"
          min={0}
          max={desk.engine.duration}
          step=".01"
          defaultValue={0}
          aria-label="Playhead"
          onChange={(e) => desk.seek(+e.target.value)}
        />
        <span className="time duration">{clock(desk.engine.duration)}</span>
      </div>
      <div className="top-actions">
        <button className="sim" onClick={settings} title="Simulator and SQ-6 settings">
          <span />
          Simulator
        </button>
        <div className="undo-pair">
          <button
            className="icon"
            disabled={!state.canUndo}
            onClick={() => desk.undo()}
            title="Undo (⌘/Ctrl Z)"
            aria-label="Undo"
          >
            <ArrowCounterClockwise />
          </button>
          <button
            className="icon"
            disabled={!state.canRedo}
            onClick={() => desk.undo(false)}
            title="Redo"
            aria-label="Redo"
          >
            <ArrowClockwise />
          </button>
        </div>
        <button className="icon" onClick={settings} title="Settings" aria-label="Settings">
          <GearSix />
        </button>
      </div>
    </header>
  )
}

function Meter({ stereo = false }: { stereo?: boolean }) {
  return (
    <canvas
      className={stereo ? 'meter stereo' : 'meter'}
      width={stereo ? 40 : 16}
      height={640}
      aria-hidden="true"
    />
  )
}
function drawMeter(canvas: HTMLCanvasElement, value: number, index = 0, stereo = false) {
  const context = canvas.getContext('2d')
  if (!context) return
  const w = stereo ? 16 : canvas.width
  const x = index * 24
  const n = 40
  const fill = clamp((value + 54) / 54, 0, 1)
  for (let i = 0; i < n; i++) {
    context.fillStyle =
      i < fill * n
        ? i >= 38
          ? '#ff735f'
          : i >= 32
            ? '#f7ca58'
            : '#5fe4a7'
        : i >= 38
          ? '#422b28'
          : i >= 32
            ? '#393529'
            : '#233b35'
    context.fillRect(x, canvas.height - (i + 1) * 16, w, 12)
  }
}
function useMeters(desk: Session, bank: number, overview: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const meters = Array.from(ref.current!.querySelectorAll<HTMLCanvasElement>('.meter'))
    let held = desk.engine.meters()
    const paint = () => {
      const values = desk.engine.meters()
      held = held.map((v, i) => Math.max(v - 2.5, values[i]))
      meters.slice(0, -1).forEach((m, i) => drawMeter(m, held[(overview ? 0 : bank * 8) + i]))
      const out = meters.at(-1)!
      drawMeter(out, held[24], 0, true)
      drawMeter(out, held[25], 1, true)
    }
    paint()
    const handle = window.setInterval(paint, 50)
    return () => clearInterval(handle)
  }, [desk, bank, overview])
  return ref
}

interface FaderProps {
  label: string
  level: number
  change: (value: number) => void
  begin: () => void
  max?: number
}
function Fader({ label, level, change, begin, max = 6 }: FaderProps) {
  const adjust = (db: number) => change(round(clamp(db, -60, max)))
  return (
    <div className="fader">
      <div className="ticks">
        {ticks.map((db) => (
          <span key={db} className={db === 0 ? 'unity' : ''} style={{ bottom: position(db) + '%' }}>
            {db === -60 ? '−∞' : db > 0 ? '+' + db : db}
          </span>
        ))}
      </div>
      <div className="rail">
        <input
          type="range"
          aria-label={label + ' fader'}
          aria-valuetext={faderText(level) + ' dB'}
          aria-orientation="vertical"
          min={0}
          max={100}
          step={0.01}
          value={position(level)}
          onPointerDown={begin}
          onChange={(e) => adjust(dbAt(+e.target.value))}
          onKeyDown={(e) => {
            const delta = (
              {
                ArrowUp: 1,
                ArrowRight: 1,
                ArrowDown: -1,
                ArrowLeft: -1,
                PageUp: 5,
                PageDown: -5,
              } as Record<string, number>
            )[e.key]
            if (delta) {
              e.preventDefault()
              begin()
              adjust(level + delta * (e.shiftKey ? 0.1 : 1))
            }
          }}
          onDoubleClick={() => {
            begin()
            adjust(0)
          }}
        />
      </div>
    </div>
  )
}
function Pan({ ch, desk }: { ch: Channel; desk: Session }) {
  const update = (value: number) =>
    desk.change([{ channel: ch.id, field: 'pan', value }], 'desk', ch.id + 'pan')
  return (
    <div className="pan">
      <span>L</span>
      <div className="dial" style={{ '--angle': ch.pan * 1.35 + 'deg' } as CSSProperties}>
        <input
          type="range"
          aria-label={ch.name + ' pan'}
          min={-100}
          max={100}
          value={ch.pan}
          onPointerDown={() => desk.begin()}
          onKeyDown={() => desk.begin()}
          onDoubleClick={() => {
            desk.begin()
            update(0)
          }}
          onChange={(e) => update(+e.target.value)}
        />
      </div>
      <span>R</span>
      <output>{panText(ch.pan)}</output>
    </div>
  )
}
function Strip({ desk, state, ch, openDetail }: Shared & { ch: Channel; openDetail?: () => void }) {
  const selected = ch.id === state.selected
  const hasSource = Boolean(state.sourceNames[ch.id])
  const change = (field: 'mute' | 'solo' | 'level', value: boolean | number, group?: string) =>
    desk.change([{ channel: ch.id, field, value }], 'desk', group)
  const select = () => desk.select(ch.id)
  const inspect = () => {
    select()
    openDetail?.()
  }
  return (
    <article
      className={'strip' + (selected ? ' selected' : '')}
      style={tint(ch.color)}
      data-channel={ch.id}
    >
      <button
        className="scribble"
        onClick={inspect}
        aria-pressed={selected}
        title={'Select channel ' + ch.id + ' · ' + ch.name}
        aria-label={'Select ' + ch.name}
      >
        <span>{pad(ch.id)}</span>
        <strong>{ch.name}</strong>
      </button>
      <Pan ch={ch} desk={desk} />
      <div className="control-pair">
        <button
          className="mute"
          aria-label={'Mute ' + ch.name}
          aria-pressed={ch.mute}
          onClick={() => change('mute', !ch.mute)}
        >
          Mute
        </button>
        <button
          className="solo"
          aria-label={'Solo ' + ch.name}
          aria-pressed={ch.solo}
          onClick={() => change('solo', !ch.solo)}
        >
          Solo
        </button>
      </div>
      <div className="lane">
        <Fader
          label={ch.name}
          level={ch.level}
          begin={() => {
            desk.begin()
            select()
          }}
          change={(n) => change('level', n, ch.id + 'level')}
        />
        <Meter />
      </div>
      <button
        className="readout"
        title={'Select ' + ch.name + ' for precise editing'}
        onClick={inspect}
        aria-label={ch.name + ' level'}
      >
        {faderText(ch.level)} <small>dB</small>
      </button>
      <button
        className="select-key"
        title={hasSource ? 'Show channel EQ' : 'No audio loaded · select to add a stem'}
        onClick={inspect}
        aria-pressed={selected}
      >
        {hasSource ? 'Sel' : 'Empty'}
      </button>
    </article>
  )
}

function Monitor({ desk, state }: Shared) {
  return (
    <article className="strip monitor" style={tint('#c1ccd6')}>
      <div className="scribble">
        <span>LOCAL</span>
        <strong>Monitor</strong>
      </div>
      <div className="monitor-symbol">
        <Headphones size={24} />
        <small>L &nbsp; R</small>
      </div>
      <div className="control-pair">
        <button
          className="mute"
          aria-label="Mute monitor"
          aria-pressed={state.silent}
          onClick={() => desk.muteOutput()}
        >
          Mute
        </button>
      </div>
      <div className="lane">
        <Fader
          label="Monitor"
          level={state.monitor}
          change={(val) => desk.monitor(val)}
          begin={() => {}}
          max={0}
        />
        <Meter stereo />
      </div>
      <div className="readout">
        {faderText(state.monitor)} <small>dB</small>
      </div>
      <button
        className="select-key"
        aria-label="Toggle monitor audio"
        onClick={() => desk.muteOutput()}
      >
        {state.silent ? <SpeakerSlash /> : <SpeakerHigh />}
      </button>
    </article>
  )
}

export function Mixer({
  desk,
  state,
  load,
  listen,
  active,
  overview,
  setOverview,
}: Shared & {
  load: () => void
  listen: () => void
  active: boolean
  overview: boolean
  setOverview: (v: boolean) => void
}) {
  const bank = Math.floor((state.selected - 1) / 8)
  const strips = useMeters(desk, bank, overview)
  useEffect(() => {
    const selected = strips.current?.querySelector<HTMLElement>('.selected')
    if (selected && strips.current) {
      const parent = strips.current
      if (
        selected.offsetLeft < parent.scrollLeft ||
        selected.offsetLeft + selected.clientWidth > parent.scrollLeft + parent.clientWidth - 90
      )
        parent.scrollLeft = selected.offsetLeft
    }
  }, [state.selected, strips, overview])
  const soloed = state.board.filter((ch) => ch.solo)
  return (
    <>
      <div className="toolbar">
        <h1>
          <FadersHorizontal weight="bold" />
          Mixer
        </h1>
        <div className="bank">
          {[0, 1, 2].map((b) => (
            <button
              key={b}
              aria-pressed={!overview && b === bank}
              onClick={() => {
                setOverview(false)
                desk.select(b * 8 + 1)
              }}
            >
              {pad(b * 8 + 1)}–{pad(b * 8 + 8)}
            </button>
          ))}
          <button
            className="overview-key"
            aria-pressed={overview}
            aria-label="24-channel overview"
            title="24-channel overview"
            onClick={() => setOverview(!overview)}
          >
            <SquaresFour weight="bold" />
            <span>All 24</span>
          </button>
        </div>
        <div className="spacer" />
        {soloed.length > 0 && (
          <button
            className="quiet clear-solos"
            onClick={() =>
              desk.change(
                soloed.map((ch) => ({ channel: ch.id, field: 'solo', value: false })),
                'desk',
              )
            }
          >
            Clear solos
          </button>
        )}
        <button className="quiet import" onClick={load} aria-label="Load stems" title="Load stems">
          <MusicNotesPlus />
          <span>Load stems</span>
        </button>
        <button
          className="primary"
          onClick={listen}
          aria-label="Listen and mix"
          title="Listen and mix"
        >
          <Ear weight="bold" />
          <span>{active ? 'Listening…' : 'Listen & mix'}</span>
        </button>
      </div>
      <div className="surface">
        <div className="strips" ref={strips}>
          {(overview ? state.board : state.board.slice(bank * 8, bank * 8 + 8)).map((ch) => (
            <Strip
              key={ch.id}
              ch={ch}
              desk={desk}
              state={state}
              openDetail={overview ? () => setOverview(false) : undefined}
            />
          ))}
          <Monitor desk={desk} state={state} />
        </div>
        {overview && (
          <section className="activity-dock" aria-label="Live activity">
            <h2>Activity</h2>
            <p>Choose a channel name to open its EQ and pan controls.</p>
            {state.events.map((ev, i) => (
              <div className="event" key={i}>
                <div>
                  <strong>{ev.source}</strong>
                  <time>{ev.time}</time>
                </div>
                <p>{ev.text}</p>
              </div>
            ))}
            <div className="event">
              <div>
                <strong>Session</strong>
              </div>
              <p>
                {state.title} · {Object.keys(state.sourceNames).length} sources loaded
              </p>
            </div>
          </section>
        )}
      </div>
    </>
  )
}
