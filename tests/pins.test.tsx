import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import type { Pin } from '../types'

const REPLY = 'Before I continue:\n\n1. Which port?\n2. Keep the old config?'

// The conversation the terminal shows: its session, and the ids of its rows.
type Chat = { id: string; rows: string[] }

const row = (uuid: string) => ({ role: 'assistant' as const, text: REPLY, toolUses: [], uuid })

// The engine beneath the plugin: an in-memory store, a pane that always places,
// the engine's own reply row as a plain Text, and a chat that /clear and /resume
// swap, emptying the session's state as they do.
function engine(on: On, store: Map<string, unknown>, chat: Chat = { id: 'sess-1', rows: ['msg-1'] }) {
  const past = new Map<string, string[]>()
  let hasState = true
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.id', async () => ({ value: chat.id }))
  on('session.messages', async (_$, e) => {
    if (e.after !== undefined) return { value: chat.rows.includes(e.after) ? [] : { deny: 'no row' } }
    return { value: chat.rows.slice(-4096).map(row) }
  })
  on('session.load', async (_$, e) => {
    past.set(chat.id, chat.rows)
    chat.rows = (e.id === undefined ? e.messages?.flatMap(m => m.handle ?? []) : past.get(e.id)) ?? []
    chat.id = e.id ?? `sess-${past.size + 1}`
    hasState = false
    // The kit takes no { id } from a test. The mod reads the id anew, not this.
    return { skip: 'swapped by the test' }
  })
  on('turn.complete', () => ({ text: '' }))
  on('state.get', { key: 'pins' }, (_$, e, next) => (hasState ? next(e) : { value: { value: undefined, version: 0 } }))
  on('state.set', { key: 'pins' }, (_$, e, next) => {
    hasState = true
    return next(e)
  })
  on('store.get', async (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', async (_$, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.open', async () => ({ value: { isPlaced: true } }))
  on('ui.render', { component: 'AssistantMessage' }, async ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.text}</Text>
  })
}

function mountReply($: Engine, text = REPLY) {
  return $.ui.mount({
    plugin: 'pins',
    surface: 'terminal',
    component: 'AssistantMessage',
    requestId: 'msg-1',
    props: { text, isFirstOfReply: true },
  })
}

function mountPane($: Engine) {
  return $.ui.mount({
    plugin: 'pins',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'pins',
    props: {
      title: 'Pins',
      isFocused: false,
      bodyColumns: 50,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
  })
}

test('pinning a reply shows it in the pane and persists it', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)

  const reply = await mountReply($)
  expect(await reply.find({ key: 'pin:msg-1', text: '📌 pin' })).toBeDefined()
  await reply.press({ key: 'pin:msg-1' })

  const pane = await mountPane($)
  expect(await pane.find({ type: 'Markdown', text: 'Which port?' })).toBeDefined()

  const saved = store.get('pins:sess-1') as Pin[]
  expect(saved.length).toBe(1)
  expect(saved[0]?.isDone).toBe(false)
})

test('done moves a pin to the done list; unpin removes it', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)

  await (await mountReply($)).press({ key: 'pin:msg-1' })
  const pane = await mountPane($)

  await pane.press({ key: 'done:msg-1' })
  expect((store.get('pins:sess-1') as Pin[])[0]?.isDone).toBe(true)
  expect(await pane.find({ type: 'Markdown' })).toBeUndefined()
  expect(await pane.find({ text: /Done \(1\)/ })).toBeDefined()

  await pane.press({ key: 'unpin:msg-1' })
  expect(store.get('pins:sess-1')).toEqual([])
})

test('pinning the same reply twice keeps one pin', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)

  const reply = await mountReply($)
  await reply.press({ key: 'pin:msg-1' })
  // Pressing again on a pinned reply unpins it.
  await reply.press({ key: 'pin:msg-1' })
  expect(store.get('pins:sess-1')).toEqual([])
})

test('the pane draws a table as a grid fitted to its width', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)
  const text = [
    'Pick one:',
    '',
    '| Id | Request | Recommendation |',
    '|----|---------|----------------|',
    '| E1 | A long request that would never fit a fifty column pane on one line | **Do first.** |',
    '| E2 | Short | Yes |',
    '',
    'Short version: E1 first.',
  ].join('\n')
  const reply = await mountReply($, text)
  await reply.press({ key: 'pin:msg-1' })

  const pane = await mountPane($)
  const markdowns = (await pane.findAll({ type: 'Markdown' })).map(m => m.text)
  expect(markdowns).toContain('Pick one:')
  expect(markdowns).toContain('**Request**')
  expect(markdowns).toContain('**Do first.**')
  expect(markdowns).toContain('Short version: E1 first.')
  expect(markdowns.some(m => m?.includes('|'))).toBe(false)
})

test('a pin from the 📌 button has a goto; a failed scroll toasts', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)
  const toasts: string[] = []
  on('ui.toast', async (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  const reply = await mountReply($)
  await reply.press({ key: 'pin:msg-1' })
  const pane = await mountPane($)
  const id = ((await store.get('pins:sess-1')) as Pin[])[0]?.id
  expect(await pane.find({ key: `goto:${id}` })).toBeDefined()
  await pane.press({ key: `goto:${id}` })
  // The kit has no transcript to scroll, so the press ends in the toast.
  expect(toasts).toHaveLength(1)
})

test('clear all asks first, then removes every pin', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)

  const reply = await mountReply($)
  await reply.press({ key: 'pin:msg-1' })
  const pane = await mountPane($)

  await pane.press({ key: 'clear-all' })
  await pane.press({ key: 'clear-all:no' })
  expect(store.get('pins:sess-1')).toHaveLength(1)

  await pane.press({ key: 'clear-all' })
  await pane.press({ key: 'clear-all:yes' })
  expect(store.get('pins:sess-1')).toEqual([])
  expect(await pane.find({ key: 'clear-all' })).toBeUndefined()
})

const endTurn = ($: Engine) => $.turn.complete({ reason: 'answer', answer: '' } as never)
const clear = ($: Engine) => $.session.load({ messages: [] })
const pinsOf = (store: Map<string, unknown>, id: string) => (store.get(`pins:${id}`) ?? []) as Pin[]
const pin = (id: string, text: string, isDone = false): Pin => ({ id, text, pinnedAt: 1, isDone })

test('pins survive /clear, twice in a row, without a goto', async ($, on) => {
  const store = new Map<string, unknown>()
  const chat = { id: 'sess-1', rows: ['msg-1'] }
  engine(on, store, chat)
  await (await mountReply($)).press({ key: 'pin:msg-1' })
  const pane = await mountPane($)
  expect(await pane.find({ key: 'goto:msg-1' })).toBeDefined()

  for (const id of ['sess-2', 'sess-3']) {
    await clear($)
    expect(chat.id).toBe(id)
    expect(await pane.find({ type: 'Markdown', text: 'Which port?' }), id).toBeDefined()
    expect(await pane.find({ key: 'goto:msg-1' }), id).toBeUndefined()
    expect(pinsOf(store, id), id).toHaveLength(1)
  }

  // Done and unpin still work, on this session's copy alone.
  await pane.press({ key: 'done:msg-1' })
  expect(pinsOf(store, 'sess-3')[0]?.isDone).toBe(true)
  await pane.press({ key: 'unpin:msg-1' })
  expect(pinsOf(store, 'sess-3')).toEqual([])
  expect(pinsOf(store, 'sess-1')).toHaveLength(1)
})

test('resuming the old session brings its pins and their goto back', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, store)
  await (await mountReply($)).press({ key: 'pin:msg-1' })
  await clear($)
  const pane = await mountPane($)
  await pane.press({ key: 'unpin:msg-1' })

  await $.session.load({ id: 'sess-1' })
  expect(await pane.find({ key: 'goto:msg-1' })).toBeDefined()
})

test('a restart after /clear brings the pins back', async ($, on) => {
  const store = new Map<string, unknown>([['pins:sess-2', [pin('msg-1', REPLY)]]])
  engine(on, store, { id: 'sess-2', rows: [] })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Markdown', text: 'Which port?' })).toBeDefined()
  expect(await pane.find({ key: 'goto:msg-1' })).toBeUndefined()
})

test('pins do not reach a new session, a resumed one, or a branch', async ($, on) => {
  const store = new Map<string, unknown>([
    ['pins:sess-0', [pin('msg-0', 'Elsewhere')]],
    ['pins:other', [pin('msg-9', 'Its own')]],
  ])
  engine(on, store)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Markdown' })).toBeUndefined()

  await (await mountReply($)).press({ key: 'pin:msg-1' })
  await $.session.load({ id: 'other' })
  expect((await pane.findAll({ type: 'Markdown' })).map(m => m.text)).toEqual(['Its own'])
  expect(pinsOf(store, 'other')).toHaveLength(1)

  await $.session.load({ messages: [{ role: 'assistant', text: REPLY, toolUses: [], handle: 'msg-1' }] })
  expect(await pane.find({ type: 'Markdown' })).toBeUndefined()
})

test('pins removed on purpose stay gone after /clear', async ($, on) => {
  const store = new Map<string, unknown>([
    ['pins:sess-1', [pin('a', 'First'), pin('b', 'Second', true), pin('c', 'Third')]],
  ])
  engine(on, store)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const pane = await mountPane($)
  const texts = async () => (await pane.findAll({ type: 'Markdown' })).map(m => m.text)

  await $.command.run({ command: 'pins', args: 'clear' } as never)
  await pane.press({ key: 'unpin:a' })
  await clear($)
  expect(await texts()).toEqual(['Third'])
  expect(pinsOf(store, 'sess-2').map(p => p.id)).toEqual(['c'])

  await $.command.run({ command: 'pins', args: 'clear all' } as never)
  await clear($)
  expect(await texts()).toEqual([])
  expect(pinsOf(store, 'sess-3')).toEqual([])
})

test('goto goes by the rows in the chat, in the same session too', async ($, on) => {
  const chat = { id: 'sess-1', rows: ['msg-1'] }
  engine(on, new Map([['pins:sess-1', [pin('msg-1', REPLY)]]]), chat)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const pane = await mountPane($)
  expect(await pane.find({ key: 'goto:msg-1' })).toBeDefined()

  chat.rows = ['msg-2']
  await endTurn($)
  expect(await pane.find({ key: 'goto:msg-1' })).toBeUndefined()

  // Too far back for one read, but there.
  chat.rows = ['msg-1', ...Array.from({ length: 4096 }, (_, i) => `row-${i}`)]
  await endTurn($)
  expect(await pane.find({ key: 'goto:msg-1' })).toBeDefined()
})

// As after --resume of a compacted session.
test('a reply drawn in the transcript has a goto, though the messages leave it out', async ($, on) => {
  const clock = mock.clock(on)
  engine(on, new Map([['pins:sess-1', [pin('msg-1', REPLY)]]]), { id: 'sess-1', rows: [] })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const pane = await mountPane($)
  expect(await pane.find({ key: 'goto:msg-1' })).toBeUndefined()

  await mountReply($)
  await clock.advance(1)
  expect(await pane.find({ key: 'goto:msg-1' })).toBeDefined()
})

test('goto knows a reply whose drawn id ends in its block number', async ($, on) => {
  const drawn = '566fa0f8-733d-4cb7-8a6b-000000000000'
  const store = new Map<string, unknown>([['pins:sess-1', [pin(drawn, 'First')]]])
  engine(on, store, { id: 'sess-1', rows: ['566fa0f8-733d-4cb7-8a6b-a5d185ab6e1a'] })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(await (await mountPane($)).find({ key: `goto:${drawn}` })).toBeDefined()
})
