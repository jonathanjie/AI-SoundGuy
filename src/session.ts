import {
  applyPlan,
  describe,
  initialChannels,
  type Channel,
  type EventEntry,
  type Operation,
  type Source,
} from './desk'
import { Engine } from './audio/engine'

export type SourceNames = Record<number, string>
export interface State {
  board: Channel[]
  selected: number
  sourceNames: SourceNames
  title: string
  monitor: number
  silent: boolean
  playing: boolean
  version: number
  events: EventEntry[]
  canUndo: boolean
  canRedo: boolean
}
const names = () =>
  Object.fromEntries(
    initialChannels()
      .slice(0, 8)
      .map((ch) => [ch.id, 'Demo · ' + ch.name]),
  )
type History = { board: Channel[]; description: string }
export class Session {
  readonly engine = new Engine()
  private state: State = {
    board: initialChannels(),
    selected: 6,
    sourceNames: names(),
    title: 'Sunday rehearsal',
    monitor: -16,
    silent: false,
    playing: false,
    version: 0,
    events: [],
    canUndo: false,
    canRedo: false,
  }
  private past: History[] = []
  private future: History[] = []
  private listeners = new Set<() => void>()
  private group?: string
  private playingRequest = 0
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  get = () => this.state
  private update(patch: Partial<State>, event?: [Source, string]) {
    const events = event
      ? [
          { source: event[0], text: event[1], time: new Date().toLocaleTimeString('en-GB') },
          ...this.state.events.slice(0, 99),
        ]
      : this.state.events
    this.state = {
      ...this.state,
      ...patch,
      events,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    }
    const { board, monitor, silent } = this.state
    if (patch.board || patch.monitor !== undefined || patch.silent !== undefined)
      this.engine.update(board, silent ? -60 : monitor)
    this.listeners.forEach((fn) => fn())
  }
  log(source: Source, text: string) {
    this.update({}, [source, text])
  }
  select(id: number) {
    if (this.state.selected !== id) this.update({ selected: id, version: this.state.version + 1 })
  }
  monitor(db: number) {
    this.update({ monitor: db, silent: false })
  }
  muteOutput() {
    this.update({ silent: !this.state.silent })
  }
  plan(ops: Operation[], kind: 'desk' | 'command' | 'listen') {
    return applyPlan(this.state.board, ops, kind)
  }
  private commit(
    board: Channel[],
    source: Source,
    description: string,
    group?: string,
    select?: number,
  ) {
    if (!group || group !== this.group) {
      this.past.push({ board: this.state.board, description })
      if (this.past.length > 100) this.past.shift()
    } else {
      this.past.at(-1)!.description = description
      this.state = { ...this.state, events: this.state.events.slice(1) }
    }
    this.group = group
    this.future = []
    this.update(
      { board, selected: select ?? this.state.selected, version: this.state.version + 1 },
      [source, description],
    )
  }
  begin() {
    this.group = undefined
  }
  change(ops: Operation[], kind: 'desk' | 'command' | 'listen', group?: string) {
    const board = this.plan(ops, kind)
    const changes = ops.filter((op) => this.state.board[op.channel - 1][op.field] !== op.value)
    if (!changes.length) return ''
    const baseline = group && this.group === group ? this.past.at(-1)!.board : this.state.board
    const summary = changes.map((op) => describe(baseline[op.channel - 1], op)).join(' · ')
    this.commit(
      board,
      kind === 'desk' ? 'Desk' : kind === 'command' ? 'Command' : 'Listen',
      summary,
      group,
      kind === 'command' ? changes[0].channel : undefined,
    )
    return summary
  }
  rename(id: number, name: string) {
    name = name.trim().slice(0, 32)
    if (name && name !== this.state.board[id - 1].name) {
      this.commit(
        this.state.board.map((c) => (c.id === id ? { ...c, name } : c)),
        'Desk',
        'Renamed channel ' + id + ' to ' + name,
      )
    }
  }
  undo(back = true) {
    const from = back ? this.past : this.future,
      to = back ? this.future : this.past
    const snapshot = from.pop()
    if (!snapshot) return
    this.group = undefined
    to.push({ board: this.state.board, description: snapshot.description })
    this.update({ board: snapshot.board, version: this.state.version + 1 }, [
      back ? 'Undo' : 'Redo',
      snapshot.description,
    ])
  }
  async play() {
    const request = ++this.playingRequest
    await this.engine.play()
    if (request !== this.playingRequest) {
      if (!this.state.playing) this.engine.pause()
      return
    }
    this.update({ playing: true })
  }
  pause() {
    this.playingRequest++
    this.engine.pause()
    this.update({ playing: false })
  }
  seek(t: number) {
    this.engine.seek(t)
    this.update({ version: this.state.version + 1 })
  }
  private clearHistory() {
    this.group = undefined
    this.past = []
    this.future = []
  }
  reset() {
    this.pause()
    this.engine.reset()
    this.clearHistory()
    this.update(
      {
        board: initialChannels(),
        sourceNames: names(),
        title: 'Sunday rehearsal',
        selected: 6,
        version: this.state.version + 1,
      },
      ['Session', 'Demo mix restored'],
    )
  }
  async load(files: File[], id?: number) {
    this.pause()
    await this.engine.load(files, id)
    const sourceNames = id ? { ...this.state.sourceNames } : {}
    const board = id
      ? this.state.board.slice()
      : initialChannels().map((ch) => ({
          ...ch,
          low: 0,
          lowMid: 0,
          highMid: 0,
          high: 0,
          level: -12,
          pan: 0,
        }))
    files.forEach((file, index) => {
      const target = id ?? index + 1
      sourceNames[target] = file.name
      const name = file.name
        .replace(/\.[^/.]+$/, '')
        .slice(0, 32)
        .trim()
      if (name) board[target - 1] = { ...board[target - 1], name }
    })
    this.clearHistory()
    this.update(
      {
        board,
        sourceNames,
        title: 'Local rehearsal',
        selected: id ?? 1,
        playing: false,
        version: this.state.version + 1,
      },
      [
        'Session',
        'Loaded ' + files.length + ' local audio ' + (files.length === 1 ? 'file' : 'files'),
      ],
    )
  }
}
