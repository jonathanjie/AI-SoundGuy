import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { X, Warning, MusicNotesPlus, ArrowCounterClockwise } from '@phosphor-icons/react'
import { config as loadConfig, emptyConfig, type Provider } from './agent/api'
import { Session } from './session'
import { Header, Mixer } from './components/Mixer'
import { Chat } from './components/Chat'
import { Listen } from './components/Listen'
import { Inspector } from './components/Inspector'
import { Settings } from './components/Settings'

export function App() {
  const [desk] = useState(() => new Session())
  const state = useSyncExternalStore(desk.subscribe, desk.get)
  const [config, setConfig] = useState(emptyConfig)
  const [provider, setProvider] = useState<Provider>('commands')
  const [view, show] = useState<'chat' | 'listen' | 'activity'>('chat')
  const [menu, setMenu] = useState(false)
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 1040px)').matches)
  const [choosingSource, setChoosingSource] = useState(false)
  const [settings, setSettings] = useState(false)
  const [overview, setOverview] = useState(false)
  const [active, setActive] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const panelVisible = (!compact || menu) && !settings && !choosingSource && !loading
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1040px)')
    const resized = () => {
      setCompact(mq.matches)
      if (!mq.matches) setMenu(false)
    }
    mq.addEventListener('change', resized)
    return () => mq.removeEventListener('change', resized)
  }, [])
  const file = useRef<HTMLInputElement>(null)
  const target = useRef<number | undefined>(undefined)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    void loadConfig().then(setConfig)
    return () => desk.engine.dispose()
  }, [desk])
  const toggle = useCallback(() => {
    if (desk.get().playing) desk.pause()
    else void desk.play().catch((e) => setError(e.message))
  }, [desk])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        loading ||
        document.querySelector('dialog[open]') ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        toggle()
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        desk.undo(!e.shiftKey)
      }
      if (e.key === 'Escape') {
        setMenu(false)
        show('chat')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [desk, toggle, loading])
  function sources() {
    setChoosingSource(true)
    modal.current?.showModal()
  }
  function pick(id?: number) {
    target.current = id
    if (file.current) {
      file.current.multiple = !id
      file.current.value = ''
      file.current.click()
    }
  }
  function closeMenu() {
    setMenu(false)
    if (view === 'listen') show('chat')
  }
  async function load(files: FileList | null) {
    if (!files?.length) return
    show('chat')
    setError('')
    setLoading(true)
    try {
      await desk.load([...files], target.current)
    } catch (e) {
      setError('Could not load the audio. ' + (e instanceof Error ? e.message : 'Try WAV or MP3.'))
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className={'app' + (overview ? ' all-channels' : '') + (menu ? ' menu-open' : '')}>
      <Header
        desk={desk}
        state={state}
        settings={() => setSettings(true)}
        menu={() => setMenu(true)}
        toggle={toggle}
        reset={sources}
      />
      {menu && <button className="scrim" aria-label="Dismiss side panel" onClick={closeMenu} />}
      <Chat
        desk={desk}
        state={state}
        view={view}
        visible={panelVisible}
        show={show}
        settings={() => setSettings(true)}
        close={closeMenu}
        provider={provider}
        config={config}
        listen={
          <Listen
            desk={desk}
            state={state}
            config={config}
            onActive={setActive}
            visible={view === 'listen' && panelVisible}
          />
        }
      />
      <main className={overview ? 'overview' : ''}>
        <Mixer
          overview={overview}
          setOverview={setOverview}
          desk={desk}
          state={state}
          active={active}
          listen={() => {
            show('listen')
            setMenu(window.innerWidth <= 1040)
          }}
          load={sources}
        />
        {!overview && (
          <Inspector
            key={state.selected}
            desk={desk}
            state={state}
            load={() => pick(state.selected)}
          />
        )}
      </main>
      <input
        type="file"
        aria-label="Choose audio files"
        accept="audio/*"
        ref={file}
        hidden
        onChange={(e) => void load(e.target.files)}
      />
      {settings && (
        <Settings
          desk={desk}
          config={config}
          provider={provider}
          setProvider={setProvider}
          close={() => setSettings(false)}
        />
      )}
      <dialog
        className="session-dialog"
        ref={modal}
        aria-label="Rehearsal source"
        onClose={() => setChoosingSource(false)}
      >
        <div className="dialog-head">
          <h2>Rehearsal source</h2>
          <button className="icon" aria-label="Close" onClick={() => modal.current?.close()}>
            <X />
          </button>
        </div>
        <p>
          Load up to 24 authorized audio files, one per strip, in file-picker order. Use the same
          length for synchronized loops. Audio analysis runs here unless you choose a model. A local
          audio model or Gemini receives short clips. Models can also receive channel names derived
          from file names.
        </p>
        <p>
          Replacing a session clears its mix, chat and undo history. To replace one stem, use its
          file name below the mixer.
        </p>
        <div className="dialog-actions">
          <button
            className="quiet"
            onClick={() => {
              show('chat')
              desk.reset()
              modal.current?.close()
            }}
          >
            <ArrowCounterClockwise />
            Restore demo
          </button>
          <button
            className="primary"
            onClick={() => {
              modal.current?.close()
              pick()
            }}
          >
            <MusicNotesPlus />
            Choose files
          </button>
        </div>
      </dialog>
      {loading && (
        <div role="status" className="loading">
          Decoding local audio…
        </div>
      )}
      {error && (
        <div role="alert" className="toast">
          <Warning />
          {error}
          <button aria-label="Dismiss" className="icon" onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}
