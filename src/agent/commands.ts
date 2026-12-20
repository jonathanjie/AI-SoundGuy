import {
  bands,
  dbText,
  faderText,
  panText,
  round,
  type Channel,
  type NumericField,
  type Reply,
} from '../desk'

const hints = 'Try “Lower lead vocal by 2 dB”, “Mute guitar”, or “Set channel 2 to minus 8 dB”.'
function clean(s: string) {
  return s
    .toLowerCase()
    .replace(/[−–]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/\bminus\s+/g, '-')
    .replace(/\bplus\s+/g, '+')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, (n) =>
      String(
        'zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(n),
      ),
    )
    .replace(/(?<=\d)\s*(db|decibels?)\b/g, '')
    .replace(/[?!,]/g, ' ')
    .replace(/\.$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}
const no = (message: string) => ({ message, changes: [] })
export function localCommand(text: string, board: Channel[], selected: number): Reply {
  let s = clean(text)
  if (
    /\b(main|master|routing|route|scene|aux|send|patch|console|hardware|phantom|gain trim|compressor|gate)\b/.test(
      s,
    )
  )
    return no(
      'Commands only affect virtual input strips. Use the separate SQ-6 link to preview the configured send.',
    )
  if (
    /\b(don't|dont|do not|never|not|without|no|shouldn't|shouldnt|won't|wouldn't|can't)\b/.test(s)
  )
    return no('I left the desk as it was. Ask for a positive action when ready.')
  if (/^(help|hi|hello|what can you do)$/.test(s)) return no(hints)
  if (/^(clear solos?|unsolo all|solo clear)$/.test(s)) {
    const changes = board
      .filter((c) => c.solo)
      .map((c) => ({ channel: c.id, field: 'solo' as const, value: false }))
    if (changes.length > 8)
      return no('More than eight channels are soloed. Use Clear solos on the desk.')
    return { message: 'Solo bus cleared.', changes }
  }
  if (/\b(and|then|except|do not|don't|not|never|all|or)\b/.test(s))
    return no('Ask for one change at a time in local command mode.')
  if (/^(list|show|which|what)( the)? (channels|inputs|tracks)( are loaded)?$/.test(s))
    return no(board.map((c) => c.id + ' ' + c.name).join(' · '))
  const numbered = s.match(/\b(?:ch(?:annel)?|input|track)\s*#?(\d+)\b/)
  let ch: Channel | undefined
  if (numbered) {
    ch = board[Number(numbered[1]) - 1]
    s = s.replace(numbered[0], ' ')
    if (/\b(?:ch(?:annel)?|input|track)\s*#?\d+\b/.test(s)) return no('Name one channel at a time.')
    if (
      board.some(
        (c) =>
          c.id !== ch?.id && clean(c.name) && (' ' + s + ' ').includes(' ' + clean(c.name) + ' '),
      )
    )
      return no('The channel number and name may disagree. Give one target.')
  } else {
    const names = board
      .map((c) => ({ c, name: clean(c.name) }))
      .filter(({ name }) => name && (' ' + s + ' ').includes(' ' + name + ' '))
      .sort((a, b) => b.name.length - a.name.length)
    if (names.length > 1 && names[0].name === names[1].name)
      return no('That name is ambiguous. Use a channel number.')
    if (names.length > 1 && names.some((item) => !names[0].name.includes(item.name)))
      return no('Name one channel at a time or use the channel number.')
    if (names.length) {
      ch = names[0].c
      s = s.replace(names[0].name, ' ')
    } else if (/\b(lead|vocals?|vox)\b/.test(s) && board[5]?.name === 'Lead vocal') {
      ch = board[5]
      s = s.replace(/\b(lead|vocals?|vox)\b/, ' ')
    } else if (/\b(it|this|selected|that|another|more)\b/.test(s)) ch = board[selected - 1]
  }
  if (!ch) return no('Name a channel or use its number. ' + hints)
  if (/\b(what|where|how|read|status|show|is|tell)\b/.test(s)) {
    const eq = bands.map((b) => b.label + ' ' + dbText(ch![b.key])).join(', ')
    return no(
      ch.name +
        ' is at ' +
        faderText(ch.level) +
        ' dB, pan ' +
        panText(ch.pan) +
        (ch.mute ? ', muted' : '') +
        (ch.solo ? ', soloed' : '') +
        '. EQ ' +
        (ch.bypass ? 'bypassed' : eq + ' dB') +
        '.',
    )
  }
  const one = (
    field: NumericField | 'mute' | 'solo' | 'bypass',
    value: number | boolean,
  ): Reply => ({ message: 'Updated ' + ch.name + '.', changes: [{ channel: ch.id, field, value }] })
  if (/\b(unmute|mute)\b/.test(s)) return one('mute', !s.includes('unmute'))
  if (/\b(solo|unsolo)\b/.test(s)) return one('solo', !s.includes('unsolo'))
  if (/\b(bypass|enable) eq\b/.test(s)) return one('bypass', s.includes('bypass'))
  const numbers = s.match(/[+-]?\d+(?:\.\d+)?/g) ?? []
  if (numbers.length > 1) return no('Give one value and use a band name for EQ.')
  const n = Number(numbers[0])
  if (s.includes('pan')) {
    if (/cent(er|re)/.test(s)) return one('pan', 0)
    if (!Number.isFinite(n)) return no('Specify the pan position, for example “Pan keys 30 left”.')
    return one('pan', s.includes('left') ? -Math.abs(n) : s.includes('right') ? Math.abs(n) : n)
  }
  const field: NumericField = /\b(low mid|lowmid|mud)s?\b/.test(s)
    ? 'lowMid'
    : /\b(high mid|highmid|presence)s?\b/.test(s)
      ? 'highMid'
      : /\b(high|treble|air)s?\b/.test(s)
        ? 'high'
        : /\b(low|bass)s?\b/.test(s)
          ? 'low'
          : 'level'
  if (!Number.isFinite(n)) return no('How many dB? ' + hints)
  const up = /\b(up|increase|boost|louder|raise|add|lift|more)\b/.test(s)
  const down = /\b(down|decrease|lower|reduce|cut|trim|less|quieter|drop|softer)\b/.test(s)
  if (up && down) return no('Did you mean up or down?')
  if (/\b(to|at|set)\b/.test(s) && !/\bby\b/.test(s)) return one(field, n)
  if (up || down) return one(field, round(ch[field] + (down ? -1 : 1) * Math.abs(n)))
  if (/^[+-]/.test(numbers[0] ?? '')) return one(field, round(ch[field] + n))
  return no(hints)
}

// A small model can do arithmetic incorrectly or answer a read with a mutation.
// Present the local interpretation explicitly when an exact request disagrees.
// The UI must still require review for every model-generated chat edit.
export function reviewModel(text: string, board: Channel[], selected: number, reply: Reply): Reply {
  const direct = localCommand(text, board, selected)
  if (
    direct.message.startsWith('Commands only affect') ||
    direct.message.startsWith('I left the desk')
  )
    return direct
  if (/^(where\b|what\b|show\b|which\b|read\b|how loud|tell me|is |are )/i.test(text.trim())) {
    const read = direct.message.includes(' dB, pan ') ? direct.message : ''
    if (reply.changes.length)
      return no(('I discarded an edit in a read-only reply. ' + read).trim())
    return read ? no(read) : reply
  }
  if (direct.changes.length === 1) {
    const op = direct.changes[0],
      model = reply.changes[0]
    if (
      reply.changes.length !== 1 ||
      model.channel !== op.channel ||
      model.field !== op.field ||
      model.value !== op.value
    )
      return {
        message:
          'The model disagreed with the local command. Review this local interpretation instead.',
        changes: direct.changes,
      }
  }
  return reply.changes.length
    ? {
        message: 'The model proposes these virtual controls. No changes yet.',
        changes: reply.changes,
      }
    : reply
}
