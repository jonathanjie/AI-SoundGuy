import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  CaretDown,
  ChatCircleText,
  Check,
  Ear,
  Faders,
  Lightning,
  Microphone,
  Pulse,
  SpeakerSimpleSlash,
  Square,
  Waveform,
  X,
  TrashSimple,
} from '@phosphor-icons/react'
import { reviewModel } from '../agent/commands'
import { voiceClip } from '../audio/analysis'
import {
  command,
  encode,
  post,
  type Configuration,
  type Message,
  type Provider,
} from '../agent/api'
import { describe, type Operation } from '../desk'
import type { Shared } from './Mixer'

interface Recognition {
  lang: string
  start(): void
  stop(): void
  abort(): void
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onend: () => void
  onerror: (event: { error: string }) => void
}
type VoiceWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

type View = 'chat' | 'activity' | 'listen'
interface ChatProps extends Shared {
  view: View
  visible: boolean
  show: (v: View) => void
  settings: () => void
  close: () => void
  config: Configuration
  provider: Provider
  listen: React.ReactNode
}
const examples = [
  { icon: Faders, text: 'Lower lead vocal by 2 dB' },
  { icon: SpeakerSimpleSlash, text: 'Mute the guitar' },
  { icon: Pulse, text: 'Boost the keys high mids by 1 dB' },
]
export function Chat({
  desk,
  state,
  view,
  visible,
  show,
  config,
  provider,
  settings,
  close,
  listen,
}: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ ops: Operation[]; version: number; labels: string[] }>()
  function decide(accept: boolean) {
    if (!preview) return
    setPreview(undefined)
    if (!accept) {
      answer('Discarded the suggestion.')
      return
    }
    if (desk.get().version !== preview.version) {
      answer('The desk changed. Request a fresh suggestion.')
      return
    }
    const details = desk.change(preview.ops, 'command')
    answer('Applied to the virtual desk.', details)
  }
  const [voice, setVoice] = useState<'off' | 'confirm' | 'on'>('off')
  const speech = useRef<AbortController | null>(null)
  const recog = useRef<Recognition | null>(null)
  const request = useRef<AbortController | null>(null)
  const history = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const append = (m: Message) => setMessages((old) => [...old.slice(-99), m])
  const answer = (text: string, details?: string) => append({ role: 'assistant', text, details })
  const name = provider === 'commands' ? 'Local commands' : config[provider] || 'Model unavailable'
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [messages, busy, view, preview])
  function cancelVoice() {
    const previous = recog.current
    recog.current = null
    speech.current?.abort()
    speech.current = null
    previous?.abort()
    setVoice('off')
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) cancelVoice()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      cancelVoice()
      request.current?.abort()
    }
  }, [])
  useEffect(() => {
    request.current?.abort()
    setMessages([])
    setPreview(undefined)
  }, [provider, state.sourceNames])
  useEffect(() => {
    if (view !== 'chat' || !visible) cancelVoice()
  }, [view, visible])
  async function submit(text: string) {
    text = text.trim()
    if (!text || busy || voice === 'on') return
    setDraft('')
    setPreview(undefined)
    append({ role: 'user', text })
    if (/^(listen|analy[sz]e|check)( to)?( the)?( mix)?[.!?]?$/i.test(text)) {
      answer('Choose an audio source and how to handle suggestions.')
      show('listen')
      return
    }
    if (/^undo[.!]?$/i.test(text)) {
      if (!state.canUndo) return answer('No previous desk edits to undo.')
      desk.undo()
      answer('Undid the last virtual desk edit.')
      return
    }
    const abort = new AbortController()
    request.current = abort
    setBusy(true)
    try {
      let result = await command(
        provider,
        text,
        state.board,
        state.selected,
        messages,
        abort.signal,
      )
      if (abort.signal.aborted) return
      if (desk.get().version !== state.version)
        return answer('The desk changed while I was working. I discarded the reply.')
      if (provider !== 'commands') {
        desk.plan(result.changes, 'command')
        result = reviewModel(text, state.board, state.selected, result)
        desk.plan(result.changes, 'command')
        const edits = result.changes.filter(
          (op) => state.board[op.channel - 1][op.field] !== op.value,
        )
        if (edits.length) {
          setPreview({
            ops: edits,
            version: state.version,
            labels: edits.map((op) => describe(state.board[op.channel - 1], op)),
          })
          answer(result.message)
          return
        }
      }
      const details = desk.change(result.changes, 'command')
      answer(result.message, details || undefined)
    } catch (e) {
      if (!abort.signal.aborted) answer(e instanceof Error ? e.message : 'No changes made.')
    } finally {
      if (request.current === abort) {
        request.current = null
        setBusy(false)
        field.current?.focus()
      }
    }
  }
  async function localDictation() {
    desk.pause()
    const controller = new AbortController()
    speech.current = controller
    setVoice('on')
    const signal = controller.signal
    try {
      const snapshot = await desk.engine.capture('mic', state.selected, signal)
      signal.throwIfAborted()
      const audio = encode(await voiceClip(snapshot))
      signal.throwIfAborted()
      const { text } = await post<{ text: string }>('transcribe', { audio }, signal)
      if (!signal.aborted) {
        setDraft(text)
        field.current?.focus()
      }
    } catch (e) {
      if (!signal.aborted)
        answer(e instanceof Error ? e.message : 'Unable to start local dictation.')
    } finally {
      if (speech.current === controller) {
        speech.current = null
        setVoice('off')
      }
    }
  }
  function record() {
    if (config.whisper) {
      void localDictation()
      return
    }
    desk.pause()
    const w = window as VoiceWindow
    const Recognizer = w.SpeechRecognition || w.webkitSpeechRecognition
    if (!Recognizer) {
      setVoice('off')
      answer(
        'Voice dictation isn’t available in this browser. Try Chrome or use your keyboard’s dictation.',
      )
      return
    }
    const rec = new Recognizer()
    rec.lang = 'en-US'
    rec.onresult = (e) => {
      if (recog.current !== rec) return
      setDraft(e.results[0][0].transcript.trim().slice(0, 1600))
      field.current?.focus()
    }
    rec.onerror = (e) => {
      if (recog.current === rec)
        answer('Dictation stopped (' + e.error + '). You can still type a command.')
    }
    rec.onend = () => {
      if (recog.current !== rec) return
      recog.current = null
      setVoice('off')
    }
    recog.current = rec
    try {
      rec.start()
      setVoice('on')
    } catch {
      recog.current = null
      setVoice('off')
      answer('Unable to start dictation. Check microphone permissions.')
    }
  }
  const last = state.events[0]
  return (
    <aside>
      <nav className="tabs" aria-label="Assistant views">
        <button aria-pressed={view === 'chat'} onClick={() => show('chat')}>
          <ChatCircleText />
          Chat
        </button>
        <button aria-pressed={view === 'listen'} onClick={() => show('listen')}>
          <Ear />
          Listen
        </button>
        <button aria-pressed={view === 'activity'} onClick={() => show('activity')}>
          <Pulse />
          Activity
        </button>
        <button className="close-mobile icon" onClick={close} aria-label="Close assistant">
          <X />
        </button>
      </nav>
      <div className="chat-pane" hidden={view !== 'chat'}>
        <div className="assistant-label">
          <button className="bare" title="Choose your assistant" onClick={settings}>
            <span className="online" />
            {name}
            <CaretDown />
          </button>
          {messages.length > 0 && (
            <button
              className="icon"
              aria-label="Clear conversation"
              disabled={busy}
              onClick={() => {
                setMessages([])
                setPreview(undefined)
              }}
            >
              <TrashSimple />
            </button>
          )}
        </div>
        <div ref={history} className="chat-scroll" aria-live="polite">
          {messages.length === 0 && (
            <div className="speaker">
              <Waveform weight="bold" />
              SoundGuy
            </div>
          )}
          {messages.length === 0 ? (
            <div className="welcome">
              <h2>Ready for soundcheck.</h2>
              <p>
                Play the rehearsal, then tell me what to change.{' '}
                {provider === 'commands'
                  ? 'I’ll move the virtual controls as we go.'
                  : 'You can review each suggestion before applying it.'}
              </p>
              {provider === 'commands' && (
                <p className="hint">Use a channel name and a dB amount, or try a command below.</p>
              )}
              <div className="examples">
                {examples.map(({ icon: Icon, text }) => (
                  <button key={text} onClick={() => void submit(text)}>
                    <Icon />
                    {text}
                  </button>
                ))}
                <button onClick={() => show('listen')}>
                  <Ear />
                  Listen to the mix
                </button>
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <div key={i} className={'message ' + m.role}>
                {m.role === 'assistant' && (
                  <div className="speaker">
                    <Waveform weight="bold" />
                    SoundGuy
                  </div>
                )}
                <div className="bubble">{m.text}</div>
                {m.details && (
                  <div className="detail">
                    <Check weight="bold" />
                    {m.details}
                  </div>
                )}
              </div>
            ))
          )}
          {preview &&
            (preview.version === state.version ? (
              <div className="proposal">
                <strong>Review before applying</strong>
                {preview.labels.map((label) => (
                  <p key={label}>{label}</p>
                ))}
                <button className="primary full" onClick={() => decide(true)}>
                  Apply to virtual desk
                </button>
                <button className="quiet full" onClick={() => decide(false)}>
                  Discard
                </button>
              </div>
            ) : (
              <p className="hint">Desk changed. Ask for a new edit.</p>
            ))}
          {busy && <div className="working">Reviewing the desk…</div>}
        </div>
        {last && (
          <button className="latest" onClick={() => show('activity')}>
            <Lightning />
            <span>{last.text}</span>
          </button>
        )}
        {voice === 'confirm' && (
          <div className="voice-confirm">
            <strong>Dictate a command?</strong>
            <p>
              {config.whisper
                ? 'Record 4 seconds for your local Whisper server.'
                : 'Your browser may send speech to its recognition service.'}{' '}
              Playback pauses. Review the transcript before sending.
            </p>
            <div>
              <button className="quiet" onClick={() => setVoice('off')}>
                Cancel
              </button>
              <button className="primary" onClick={record}>
                Start dictation
              </button>
            </div>
          </div>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(draft)
          }}
        >
          <textarea
            ref={field}
            rows={2}
            aria-label="Message SoundGuy"
            maxLength={1600}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={voice === 'on' ? 'Listening to your voice…' : 'Ask SoundGuy…'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void submit(draft)
              }
            }}
          />
          <div>
            <button
              className={'icon mic ' + (voice === 'on' ? 'recording' : '')}
              type="button"
              aria-label={voice === 'on' ? 'Stop dictation' : 'Voice command'}
              title="Dictate a command"
              onClick={() =>
                voice === 'on'
                  ? config.whisper
                    ? speech.current?.abort()
                    : recog.current?.stop()
                  : setVoice(voice === 'confirm' ? 'off' : 'confirm')
              }
            >
              <Microphone weight="fill" />
            </button>
            <span>
              {voice === 'on'
                ? config.whisper
                  ? 'Whisper · tap to cancel'
                  : 'Recording'
                : provider === 'gemini'
                  ? 'Gemini · cloud'
                  : provider === 'local'
                    ? 'Local LLM'
                    : 'Offline · rules'}
            </span>
            {busy ? (
              <button
                key="stop"
                type="button"
                className="send"
                onClick={() => request.current?.abort()}
                aria-label="Stop model"
              >
                <Square weight="fill" />
              </button>
            ) : (
              <button
                key="send"
                className="send"
                type="submit"
                disabled={!draft.trim() || voice === 'on'}
                aria-label="Send message"
              >
                <ArrowUp weight="bold" />
              </button>
            )}
          </div>
        </form>
        <div className="footnote">Virtual mixer only · SQ writes isolated</div>
      </div>
      <div className="side-scroll" hidden={view !== 'activity'}>
        <h2>Activity</h2>
        {state.events.length === 0 && (
          <p>Changes from the desk, chat and listening assistant will appear here.</p>
        )}
        {state.events.map((ev, i) => (
          <div className="event" key={i}>
            <div>
              <strong>{ev.source}</strong>
              <time>{ev.time}</time>
            </div>
            <p>{ev.text}</p>
          </div>
        ))}
      </div>
      <div className="side-scroll listen" hidden={view !== 'listen'}>
        {listen}
      </div>
    </aside>
  )
}
