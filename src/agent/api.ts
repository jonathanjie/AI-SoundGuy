import { responseSchema, type Channel, type Reply, type Operation } from '../desk'
import { localCommand } from './commands'
import { listeningClip, type Input, type Metrics, type Snapshot, advise } from '../audio/analysis'

export type Provider = 'commands' | 'local' | 'gemini'
export type Analyzer = 'signal' | 'localAudio' | 'gemini'
export interface Configuration {
  localAudio: string | null
  whisper: boolean
  local: string | null
  gemini: string | null
  bridge: { source: string; destination: string } | null
}
export const emptyConfig: Configuration = {
  localAudio: null,
  whisper: false,
  local: null,
  gemini: null,
  bridge: null,
}
export interface Message {
  role: 'user' | 'assistant'
  text: string
  details?: string
}
export async function config(): Promise<Configuration> {
  if (document.getElementById('standalone-capture') || location.protocol === 'file:')
    return emptyConfig
  try {
    const res = await fetch('/api/config')
    if (!res.ok || !res.headers.get('Content-Type')?.includes('application/json'))
      return emptyConfig
    return await res.json()
  } catch {
    return emptyConfig
  }
}
export async function post<T>(endpoint: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.headers.get('Content-Type')?.includes('application/json'))
    throw new Error('Start the local server with npm start for this feature.')
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || 'The server could not finish the request.')
  return value
}
async function request(body: unknown, signal: AbortSignal) {
  const answer = responseSchema.safeParse(await post('agent', body, signal))
  if (!answer.success)
    throw new Error('The model returned an invalid desk operation. No changes made.')
  return answer.data
}
export function command(
  provider: Provider,
  text: string,
  channels: Channel[],
  selected: number,
  history: Message[],
  signal: AbortSignal,
): Promise<Reply> {
  if (provider === 'commands') return Promise.resolve(localCommand(text, channels, selected))
  return request(
    {
      provider,
      text,
      channels,
      selected,
      history: history.slice(-8).map(({ role, text, details }) => ({
        role,
        text: (text + (details ? ' ' + details : '')).slice(0, 1600),
      })),
    },
    signal,
  )
}
export function encode(data: Uint8Array) {
  let str = ''
  for (let i = 0; i < data.length; i += 16384)
    str += String.fromCharCode(...data.subarray(i, i + 16384))
  return btoa(str)
}
export function listen(
  input: Input,
  analyzer: Analyzer,
  snapshot: Snapshot,
  metrics: Metrics,
  channels: Channel[],
  selected: number,
  signal: AbortSignal,
): Promise<Reply> {
  if (metrics.rms < -60)
    return Promise.resolve({
      message: 'Too little signal. Check the source and try again.',
      changes: [],
    })
  if (analyzer === 'signal')
    return Promise.resolve(advise(input, metrics, snapshot.levels, channels, selected))
  const { bytes, trimDb } = listeningClip(snapshot.samples, snapshot.sampleRate)
  const audio = encode(bytes)
  return request(
    {
      provider: analyzer,
      text: 'Assess this excerpt and make a single subtle adjustment if warranted.',
      selected,
      channels,
      listen: { input, audio, metrics, trimDb, levels: snapshot.levels },
    },
    signal,
  )
}
export function validateTarget(
  ops: Operation[],
  input: Input,
  selected: number,
  levels: Record<number, number>,
) {
  if (ops.some((op) => (input === 'mix' ? !(levels[op.channel] > -60) : op.channel !== selected)))
    throw new Error('The suggestion targeted a different or silent channel. No changes made.')
}
