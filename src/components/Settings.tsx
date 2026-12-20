import { useRef, useEffect, useState } from 'react'
import { X, PlugsConnected, Warning, CheckCircle, Waveform } from '@phosphor-icons/react'
import type { Session } from '../session'
import { post, type Provider, type Configuration } from '../agent/api'

interface Props {
  config: Configuration
  provider: Provider
  setProvider: (p: Provider) => void
  desk: Session
  close: () => void
}
interface SqResult {
  mode: 'fake' | 'ethernet'
  route: { input: number; aux: number }
  level?: { raw: number; approx_db: number | null }
  requires_reconciliation?: boolean
  pending_operator_approval?: { id: number; remaining_seconds: number }
}
function SendPanel({ config, desk }: Pick<Props, 'config' | 'desk'>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [value, setValue] = useState(-18)
  const [live, setLive] = useState<SqResult>()
  const [pending, setPending] = useState<SqResult>()
  const bridge = config.bridge
  async function submit(action: 'read' | 'propose') {
    setError('')
    setBusy(true)
    setPending(undefined)
    try {
      const result = await post<SqResult>(
        'sq',
        action === 'read' ? { action } : { action, db: value },
      )
      const context = result.mode === 'fake' ? 'Fixture' : 'Ethernet'
      if (action === 'read') {
        setLive(result)
        desk.log('SQ-6', context + ' · read raw ' + result.level?.raw)
      } else {
        setPending(result)
        setLive(undefined)
        desk.log('SQ-6', context + ' · preview only · ' + value + ' dB')
      }
    } catch (e) {
      setLive(undefined)
      setError(e instanceof Error ? e.message : 'Read failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="setup-section">
      <h3>
        <PlugsConnected />
        SQ-6 send <small>{bridge ? 'Configured' : 'Disabled'}</small>
      </h3>
      <p>The simulator stays separate. Only the Rust operator can approve a physical change.</p>
      {bridge ? (
        <>
          <strong>
            {bridge.source} → {bridge.destination}
          </strong>
          <div className="bridge-form">
            <button className="quiet" disabled={busy} onClick={() => void submit('read')}>
              Read send
            </button>
            <select
              aria-label="Proposed send level"
              value={value}
              onChange={(e) => setValue(Number(e.target.value))}
            >
              {Array.from({ length: 9 }, (_, i) => (
                <option key={i} value={i - 24}>
                  {i - 24} dB
                </option>
              ))}
            </select>
            <button
              className="quiet"
              disabled={
                busy ||
                !live?.level ||
                live.requires_reconciliation ||
                live.level.approx_db === null
              }
              onClick={() => void submit('propose')}
            >
              Propose
            </button>
          </div>
          {live && (
            <p>
              {live.mode === 'fake' ? 'Fixture' : 'Ethernet'} · Input {live.route.input} → Aux{' '}
              {live.route.aux} · Raw {live.level?.raw} · {live.level?.approx_db ?? 'unknown'} dB
              {live.requires_reconciliation ? ' · Inspect operator terminal' : ''}
            </p>
          )}
          {pending && (
            <p className="success">
              Preview {pending.pending_operator_approval?.id} sent. Review the route and expiry in
              the operator terminal. No write has been requested.
            </p>
          )}
          {error && (
            <p role="alert" className="warning">
              {error}
            </p>
          )}
        </>
      ) : (
        <p>
          For a supervised send, configure SQ_SOCKET, SQ_SOURCE and SQ_DESTINATION in .env and start
          the operator. See the bridge guide.
        </p>
      )}
    </section>
  )
}
export function Settings({ config, provider, setProvider, desk, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [choice, setChoice] = useState(provider)
  const [agree, setAgree] = useState(provider === 'gemini')
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog ref={dialog} className="settings" onCancel={close} aria-label="Settings">
      <div className="dialog-head">
        <h2>Settings</h2>
        <button className="icon" aria-label="Close settings" onClick={close}>
          <X />
        </button>
      </div>
      <section className="setup-section">
        <h3>
          <Waveform />
          Chat assistant
        </h3>
        <p>
          Switching the assistant clears this conversation. Local commands work without a model.
        </p>
        <label>
          Provider
          <select value={choice} onChange={(e) => setChoice(e.target.value as Provider)}>
            <option value="commands">Local commands · built in</option>
            <option value="local" disabled={!config.local}>
              Local LLM · {config.local ?? 'not configured'}
            </option>
            <option value="gemini" disabled={!config.gemini}>
              Gemini · {config.gemini ?? 'not configured'}
            </option>
          </select>
        </label>
        {choice === 'gemini' && (
          <label className="check">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            Send my commands, recent chat, channel names and settings to Google. Audio is enabled
            separately.
          </label>
        )}
        {!config.local && !config.gemini && (
          <p>
            Use the full project to configure a model in .env and run npm start. API keys stay on
            your server.
          </p>
        )}
        <button
          className="primary"
          disabled={choice === 'gemini' && !agree}
          onClick={() => {
            setProvider(choice)
            close()
          }}
        >
          <CheckCircle />
          Use assistant
        </button>
      </section>
      <SendPanel config={config} desk={desk} />
      <div className="info">
        <Warning />
        Use authorized rehearsal audio. Keep monitor volume low before pressing play.
      </div>
    </dialog>
  )
}
