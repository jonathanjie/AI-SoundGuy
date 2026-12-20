import { z } from 'zod'
// Avoid dynamic code generation under the local server’s strict CSP.
z.config({ jitless: true })

export const bands = [
  { key: 'low', label: 'Low', hz: 120, text: '120 Hz', type: 'lowshelf' },
  { key: 'lowMid', label: 'Low mid', hz: 400, text: '400 Hz', type: 'peaking' },
  { key: 'highMid', label: 'High mid', hz: 2500, text: '2.5 kHz', type: 'peaking' },
  { key: 'high', label: 'High', hz: 8000, text: '8 kHz', type: 'highshelf' },
] as const
export type Band = (typeof bands)[number]['key']
export const fields = [
  'level',
  'pan',
  'low',
  'lowMid',
  'highMid',
  'high',
  'mute',
  'solo',
  'bypass',
] as const
export type Field = (typeof fields)[number]
export type NumericField = Exclude<Field, 'mute' | 'solo' | 'bypass'>
export const EQ_KEYS: Band[] = bands.map((b) => b.key)
export const LIMITS: Record<NumericField, [number, number]> = {
  level: [-60, 6],
  pan: [-100, 100],
  low: [-9, 9],
  lowMid: [-9, 9],
  highMid: [-9, 9],
  high: [-9, 9],
}
export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}
export function round(n: number) {
  return Math.round(n * 10) / 10
}
export function dbText(db: number) {
  return (db > 0 ? '+' : '') + db.toFixed(1)
}
export function faderText(db: number) {
  return db <= -60 ? '−∞' : dbText(db)
}
export const pad = (n: number) => String(n).padStart(2, '0')
export const clock = (n: number) => pad(Math.floor(n / 60)) + ':' + pad(Math.floor(n % 60))
export const panText = (n: number) => (n === 0 ? 'C' : (n > 0 ? 'R' : 'L') + Math.abs(n))
export const amp = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20))
export const decibels = (v: number) => Math.max(-96, 20 * Math.log10(Math.max(1e-6, v)))

const layout: [string, string, number, number][] = [
  ['Kick', '#f2a66c', -6, 0],
  ['Snare', '#f2a66c', -10, -6],
  ['Bass', '#e0cc6a', -8, 0],
  ['Guitar', '#87c6fa', -12, -34],
  ['Keys', '#87c6fa', -13, 28],
  ['Lead vocal', '#65dfbb', -5, 0],
  ['Backing', '#65dfbb', -14, 18],
  ['Pad', '#bd9df7', -15, -8],
  ['Hi-hat', '#f2a66c', -12, -20],
  ['Tom 1', '#f2a66c', -12, 22],
  ['Tom 2', '#f2a66c', -12, -22],
  ['OH pair', '#f2a66c', -15, 0],
  ['Acoustic', '#87c6fa', -12, 30],
  ['Piano', '#87c6fa', -12, 0],
  ['Vocal 3', '#65dfbb', -12, -20],
  ['Vocal 4', '#65dfbb', -12, 20],
  ['Pulpit', '#e590ab', -12, 0],
  ['Host', '#e590ab', -12, 0],
  ['Guest', '#e590ab', -12, 0],
  ['Room L', '#bd9df7', -18, -100],
  ['Room R', '#bd9df7', -18, 100],
  ['Tracks', '#bd9df7', -14, 0],
  ['Click', '#abd1be', -20, 0],
  ['Spare', '#a8b2bd', -20, 0],
]
export interface Channel extends Record<NumericField, number> {
  id: number
  name: string
  color: string
  mute: boolean
  solo: boolean
  bypass: boolean
}
export function initialChannels(): Channel[] {
  return layout.map(([name, color, level, pan], i) => ({
    id: i + 1,
    name,
    color,
    level,
    pan,
    mute: false,
    solo: false,
    bypass: false,
    low: i === 5 ? -2 : 0,
    lowMid: i === 5 ? -1 : 0,
    highMid: i === 5 ? 1.5 : 0,
    high: 0,
  }))
}
export const audible = (ch: Channel, solo: boolean) =>
  !ch.mute && (!solo || ch.solo) && ch.level > -60
export const operation = z
  .object({
    channel: z.number().int().min(1).max(layout.length),
    field: z.enum(fields),
    value: z.union([z.number(), z.boolean()]),
  })
  .strict()
export type Operation = z.infer<typeof operation>
export const responseSchema = z
  .object({
    message: z.string().trim().min(1).max(800),
    changes: z.array(operation).max(8),
  })
  .strict()
export type Reply = z.infer<typeof responseSchema>
export type Source = 'Desk' | 'Command' | 'Listen' | 'Undo' | 'Redo' | 'Session' | 'SQ-6'
export interface EventEntry {
  time: string
  source: Source
  text: string
}
export function valueText(field: Field, value: number | boolean) {
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  return field === 'pan'
    ? panText(value)
    : (field === 'level' ? faderText(value) : dbText(value)) + ' dB'
}
export function describe(ch: Channel, op: Operation) {
  const field = bands.find((b) => b.key === op.field)?.label ?? op.field
  return (
    ch.name +
    ' · ' +
    field +
    ' ' +
    valueText(op.field, ch[op.field]) +
    ' → ' +
    valueText(op.field, op.value)
  )
}
// Validate the entire plan before making even one edit. Model output is data only.
export function applyPlan(
  board: Channel[],
  operations: Operation[],
  kind: 'desk' | 'command' | 'listen',
) {
  const max = kind === 'listen' ? 1 : kind === 'command' ? 8 : board.length * fields.length
  const ops = z.array(operation).max(max).parse(operations)
  const next = board.slice()
  const used = new Set<string>()
  for (const op of ops) {
    const { channel, field, value } = op
    const ch = next[channel - 1]
    const key = channel + ':' + field
    if (!ch || used.has(key)) throw new Error('Ambiguous channel or duplicate control.')
    used.add(key)
    if (typeof ch[field] !== typeof value) throw new Error('Unexpected control type.')
    if (kind === 'listen' && field !== 'level' && !EQ_KEYS.includes(field as Band))
      throw new Error('Listening can change level or EQ only.')
    if (typeof value === 'number') {
      const [lo, hi] = LIMITS[field as NumericField]
      if (
        value < lo ||
        value > hi ||
        !Number.isFinite(value) ||
        round(value) !== value ||
        (field === 'pan' && !Number.isInteger(value))
      )
        throw new Error('Control value outside its allowed range.')
      const delta = Math.abs(value - (ch[field] as number))
      if (kind === 'listen' && delta > 2.00001)
        throw new Error('Listening is limited to 2 dB per pass.')
      if (kind === 'command' && field !== 'pan' && delta > 12.00001)
        throw new Error('Use the fader for a move larger than 12 dB.')
      if (
        kind === 'listen' &&
        (!audible(
          ch,
          board.some((c) => c.solo),
        ) ||
          (ch.bypass && field !== 'level'))
      )
        throw new Error('That control is inaudible.')
    }
    next[channel - 1] = { ...ch, [field]: value }
  }
  return next
}

// The practical travel is concentrated near unity. This taper is for Web Audio only.
const scale = [
  [-60, 0],
  [-40, 10],
  [-30, 20],
  [-20, 34],
  [-10, 54],
  [-5, 68],
  [0, 84],
  [6, 100],
]
function taper(value: number, column: 0 | 1) {
  const other = 1 - column
  for (let i = 1; i < scale.length; i++) {
    const a = scale[i - 1],
      b = scale[i]
    if (value <= b[column])
      return (
        a[other] +
        clamp((value - a[column]) / (b[column] - a[column]), 0, 1) * (b[other] - a[other])
      )
  }
  return scale.at(-1)![other]
}
export const position = (db: number) => taper(db, 0)
export const dbAt = (percent: number) => round(taper(percent, 1))
export const ticks = scale.map((p) => p[0]).reverse()
