import { describe, expect, it } from 'vitest'
import {
  applyPlan,
  initialChannels,
  dbAt,
  position,
  responseSchema,
  type Operation,
} from '../src/desk'
import { localCommand, reviewModel } from '../src/agent/commands'
import { Session } from '../src/session'
import { validateTarget } from '../src/agent/api'

const board = initialChannels()
describe('offline conversation', () => {
  it.each([
    ['Lower lead vocal by 2 dB', 6, 'level', -7],
    ['Set channel 2 to minus eight decibels', 2, 'level', -8],
    ['Turn it down two dB.', 6, 'level', -7],
    ['Another 1 dB down', 6, 'level', -6],
    ['Unmute keys', 5, 'mute', false],
    ['Mute the guitar', 4, 'mute', true],
    ['Solo the bass', 3, 'solo', true],
    ['Pan keys 30 left', 5, 'pan', -30],
    ['Boost the keys high mids by 1 dB', 5, 'highMid', 1],
    ['Cut bass low mids by 2 dB', 3, 'lowMid', -2],
    ['Raise lead by 0.5 dB', 6, 'level', -4.5],
    ['Bypass EQ on snare', 2, 'bypass', true],
  ] as const)('%s', (text, channel, field, value) => {
    expect(localCommand(text, board, 6).changes).toEqual([{ channel, field, value }])
  })
  it.each([
    'What is the kick level?',
    'Recall scene 2',
    'Turn main up',
    'Move Aux 3',
    'Mute everything',
    'Don’t mute guitar',
    'Mute channel 4 channel 1',
    'Mute channel 4 keys',
    'Raise ghost by 6',
    'Mute lead vocal and guitar',
    'Lower channel 0 by 1 dB',
    'Set phantom power on input 3',
  ])('avoids edits for %s', (s) => {
    expect(localCommand(s, board, 6).changes).toEqual([])
  })
  it('uses the current channel name', () => {
    const session = new Session()
    session.rename(6, 'Soprano')
    expect(localCommand('Mute soprano', session.get().board, 6).changes[0].channel).toBe(6)
    expect(localCommand('Mute lead vocal', session.get().board, 6).changes).toHaveLength(0)
  })
})
describe('state, guardrails and reversible automation', () => {
  const op: Operation = { channel: 6, field: 'level', value: -7 }
  it('roundtrips the whole virtual fader', () => {
    for (let i = -600; i <= 60; i++) expect(dbAt(position(i / 10))).toEqual(i / 10)
  })
  it('rejects a complete batch on one bad edit', () => {
    const session = new Session()
    expect(() =>
      session.change([op, { channel: 1, field: 'pan', value: 300 }], 'command'),
    ).toThrow()
    expect(session.get().board[5].level).toBe(-5)
    expect(session.get().canUndo).toBe(false)
  })
  it('limits the scope of a model', () => {
    for (const bad of [
      { channel: 0 },
      { channel: 25 },
      { value: '-5' },
      { value: false },
      { field: 'send' },
      { value: 7 },
      { value: NaN },
      { value: -35 },
      { value: Infinity },
      { value: 1.01 },
      { cmd: 'approve' },
    ]) {
      expect(() => applyPlan(board, [{ ...op, ...bad } as Operation], 'command')).toThrow()
    }
    expect(() => applyPlan(board, [op, op], 'command')).toThrow()
    expect(
      responseSchema.safeParse({ message: 'ok', changes: [op], tool: 'approve' }).success,
    ).toBe(false)
  })
  it('limits listening to one audible EQ or level move of 2 dB', () => {
    expect(applyPlan(board, [op], 'listen')[5].level).toEqual(-7)
    for (const bad of [
      { value: -7.1 },
      { field: 'mute', value: true },
      { field: 'pan', value: 1 },
    ]) {
      expect(() => applyPlan(board, [{ ...op, ...bad } as Operation], 'listen')).toThrow()
    }
    expect(() => applyPlan(board, [op, { ...op, channel: 2 }], 'listen')).toThrow()
    const muted = applyPlan(board, [{ ...op, field: 'mute', value: true }], 'desk')
    expect(() => applyPlan(muted, [op], 'listen')).toThrow()
    expect(() => validateTarget([op], 'channel', 2, {})).toThrow()
    expect(() => validateTarget([op], 'mix', 2, { 6: -96 })).toThrow()
    expect(() => validateTarget([op], 'mic', 6, {})).not.toThrow()
  })
  it('groups one drag and invalidates redo on another gesture', () => {
    const s = new Session()
    s.change([op], 'desk', 'drag')
    s.change([{ ...op, value: -14 }], 'desk', 'drag')
    expect(s.get().events).toHaveLength(1)
    s.undo()
    expect(s.get().board[5].level).toBe(-5)
    expect(s.get().canUndo).toBe(false)
    s.undo(false)
    expect(s.get().board[5].level).toBe(-14)
    s.undo()
    s.change([op], 'command')
    expect(s.get().canRedo).toBe(false)
    expect(s.get().board[5].level).toBe(-7)
  })
})

it('corrects a conflicting model suggestion only as an explicit local preview', () => {
  const proposed = reviewModel(
    'Give the guitar a little more air, about 1 dB on the high shelf.',
    board,
    6,
    {
      message: 'Done',
      changes: [
        { channel: 4, field: 'high', value: -1 },
        { channel: 4, field: 'highMid', value: 1 },
      ],
    },
  )
  expect(proposed.message).toContain('disagreed')
  expect(proposed.changes).toEqual([{ channel: 4, field: 'high', value: 1 }])
  expect(board[3].high).toBe(0)
})
