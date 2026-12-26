import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import type { Todo } from '../types'

const DIR = '/work/helper'
const ON = { options: { todosDirectory: DIR, todosTitle: 'For you' } }
const TOOL = 'mcp__pins__todos'

// What outlives a session: the values the plugin's store holds.
type Disk = Map<string, unknown>

type Seen = { tools: string[]; opens: unknown[]; copies: string[]; contexts: (readonly string[])[]; isDropping: boolean }

function engine(on: On, disk: Disk = new Map(), root = DIR): Seen {
  const seen: Seen = { tools: [], opens: [], copies: [], contexts: [], isDropping: false }
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: root }))
  on('fs.stat', (_$, e) => ({
    value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false, realPath: e.path.replace('/link/', '/work/') },
  }))
  on('env.get', () => ({ value: '/work' }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.register', (_$, e) => {
    seen.tools.push(e.name)
    return { value: { tool: TOOL } }
  })
  on('store.set', { key: 'todos' }, async (_$, e, next) => {
    const answer = await next(e)
    disk.set(e.key, e.value)
    return answer
  })
  mock.store(on, Object.fromEntries(disk))
  on('ui.open', (_$, e) => {
    seen.opens.push(e)
    return { value: { isPlaced: true } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.copy', (_$, e) => {
    seen.copies.push(e.text)
    return { value: { isCopied: true as const } }
  })
  on('prompt.submit', (_$, e) => {
    if (seen.isDropping) return { drop: 'not now' }
    seen.contexts.push(e.context ?? [])
    return { text: e.text }
  })
  return seen
}

const start = ($: Engine, isInteractive = true) =>
  $.session.start({ cwd: DIR, surface: isInteractive ? 'terminal' : null, isInteractive })

const call = ($: Engine, action: string, items?: object[]) => $.tool.call({ tool: TOOL, action, ...(items ? { items } : {}) })

const prompt = ($: Engine, kind: 'composer' | 'task-notification' = 'composer') =>
  $.prompt.submit({ text: 'Next question', wait: false, origin: { kind } })

const pane = ($: Engine) =>
  $.ui.mount({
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

const saved = (disk: Disk) => (disk.get('todos') ?? []) as Todo[]

function todo(id: string, title: string, isDone = false): Todo {
  return { id, title, details: '', createdAt: 1, updatedAt: 1, isDone, isDoneTold: isDone }
}

const onDisk = (...list: Todo[]): Disk => new Map([['todos', list]])

test('add puts several to-dos in the pane, and opens it without focus', ON, async ($, on) => {
  const disk: Disk = new Map()
  const seen = engine(on, disk)
  await start($)
  expect(seen.tools).toEqual(['todos'])
  expect(seen.opens).toHaveLength(0)

  await call($, 'add', [{ title: 'Water the\nferns', details: 'Use the **green** can.' }, { title: 'Buy stamps' }])
  expect(saved(disk).map(t => t.title)).toEqual(['Water the ferns', 'Buy stamps'])
  expect(seen.opens).toHaveLength(1)
  expect(seen.opens[0]).not.toHaveProperty('focus')

  const ui = await pane($)
  expect(await ui.find({ type: 'Text', text: 'For you' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Water the ferns' })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: 'green' })).toBeDefined()
})

test('a tick collapses a to-do into Done, and an untick reopens it', ON, async ($, on) => {
  const disk = onDisk({ ...todo('a1', 'Water the ferns'), details: 'Use the green can.' })
  engine(on, disk)
  await start($)
  const ui = await pane($)

  await ui.press({ key: 'todo:a1' })
  expect(saved(disk)[0]?.isDone).toBe(true)
  expect(await ui.find({ text: /Done \(1\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown' })).toBeUndefined()

  await ui.press({ key: 'todo:a1' })
  expect(saved(disk)[0]?.isDone).toBe(false)
  expect(await ui.find({ type: 'Markdown', text: 'green can' })).toBeDefined()
})

test('a code block is copied exactly, without its fence or list indent', ON, async ($, on) => {
  const details = '1. Run:\n   ```sh\n   if true; then\n     echo hi\n   fi\n   ```\n2. Paste:\n\n~~~\nDear team,\n```\nBye\n~~~'
  const seen = engine(on, onDisk({ ...todo('a1', 'Set up'), details }))
  await start($)
  const ui = await pane($)

  for (const button of await ui.findAll({ type: 'Button', text: 'copy' })) await ui.press({ key: button.key ?? '' })
  expect(seen.copies).toEqual(['if true; then\n  echo hi\nfi', 'Dear team,\n```\nBye'])
})

test('a tick is told once, with the next prompt the person sends', ON, async ($, on) => {
  const seen = engine(on, onDisk(todo('a1', 'Water the ferns'), todo('b2', 'Buy stamps', true)))
  await start($)
  await prompt($)
  expect(seen.contexts).toEqual([[]])

  const ui = await pane($)
  await ui.press({ key: 'todo:a1' })
  await ui.press({ key: 'todo:b2' })
  // A tick starts no turn, and a notification does not use the note up.
  expect(seen.contexts).toHaveLength(1)
  await prompt($, 'task-notification')
  expect(seen.contexts[1]).toEqual([])

  await prompt($)
  expect(seen.contexts[2]).toHaveLength(1)
  expect(seen.contexts[2]?.[0]).toMatch(/done: "Water the ferns" \(a1\)\. Unticked, open again: "Buy stamps" \(b2\)/)
  await prompt($)
  expect(seen.contexts[3]).toEqual([])
})

test('a tick taken back before the next prompt is not told', ON, async ($, on) => {
  const seen = engine(on, onDisk(todo('a1', 'Water the ferns')))
  await start($)
  const ui = await pane($)
  await ui.press({ key: 'todo:a1' })
  await ui.press({ key: 'todo:a1' })
  await prompt($)
  expect(seen.contexts).toEqual([[]])
})

test('a note on a prompt that was dropped comes with the one after', ON, async ($, on) => {
  const seen = engine(on, onDisk(todo('a1', 'Water the ferns')))
  await start($)
  await (await pane($)).press({ key: 'todo:a1' })
  seen.isDropping = true
  await prompt($)
  seen.isDropping = false
  await prompt($)
  expect(seen.contexts).toHaveLength(1)
  expect(seen.contexts[0]?.[0]).toContain('Water the ferns')
})

test('the tool updates, completes, lists, and removes; its own changes are not told', ON, async ($, on) => {
  const disk = onDisk(todo('a1', 'Water the ferns'), todo('b2', 'Buy stamps'))
  const seen = engine(on, disk)
  await start($)

  await call($, 'update', [{ id: 'a1', title: 'Water the moss' }, { id: 'b2', details: 'Ten of them.' }])
  expect(saved(disk).map(t => [t.title, t.details])).toEqual([['Water the moss', ''], ['Buy stamps', 'Ten of them.']])
  await call($, 'complete', [{ id: 'a1' }])
  await prompt($)
  expect(seen.contexts).toEqual([[]])

  const { result } = await call($, 'list')
  expect(JSON.parse(String(result)).items).toMatchObject([
    { id: 'a1', state: 'done' },
    { id: 'b2', state: 'open', details: 'Ten of them.' },
  ])
  await call($, 'remove', [{ id: 'a1' }, { id: 'b2' }])
  expect(saved(disk)).toEqual([])
})

test('a call with one bad item changes nothing', ON, async ($, on) => {
  const disk = onDisk(todo('a1', 'Water the ferns'))
  engine(on, disk)
  await start($)
  const bad: [string, object[] | undefined][] = [
    ['complete', [{ id: 'a1' }, { id: 'nope' }]],
    ['add', [{ title: 'Fine' }, { title: '  ' }]],
    ['update', [{ id: 'a1' }]],
    ['remove', undefined],
    ['explode', [{ id: 'a1' }]],
  ]
  for (const [action, items] of bad) {
    const answer = await call($, action, items)
    expect(answer.isError ?? answer.deny !== undefined, action).toBe(true)
  }
  expect(saved(disk)).toEqual([todo('a1', 'Water the ferns')])
})

test('a new session shows the to-dos and tells a tick the last one did not', ON, async ($, on) => {
  const seen = engine(on, onDisk({ ...todo('a1', 'Water the ferns'), isDone: true }, todo('b2', 'Buy stamps')))
  await start($)
  expect(seen.opens).toHaveLength(1)
  expect(await (await pane($)).find({ type: 'Text', text: 'Buy stamps' })).toBeDefined()
  await prompt($)
  expect(seen.contexts[0]?.[0]).toContain('Water the ferns')
})

test('to-dos stay in the pane after /clear empties the session state', ON, async ($, on) => {
  engine(on, onDisk(todo('a1', 'Water the ferns')))
  on('state.get', { key: 'todos' }, () => ({ value: { value: undefined, version: 0 } }))
  await start($)
  expect(await (await pane($)).find({ type: 'Text', text: 'Water the ferns' })).toBeDefined()
})

test('/pins clear all leaves to-dos alone', ON, async ($, on) => {
  const disk = onDisk(todo('a1', 'Water the ferns'), todo('b2', 'Buy stamps', true))
  engine(on, disk)
  await start($)
  for (const args of ['clear', 'clear all']) await $.command.run({ command: 'pins', args } as never)
  expect(saved(disk)).toHaveLength(2)
})

for (const directory of ['~/helper', '/link/helper/'])
  test(`the directory may be written ${directory}`, { options: { todosDirectory: directory } }, async ($, on) => {
    const seen = engine(on)
    await start($)
    expect(seen.tools).toEqual(['todos'])
  })

async function expectNothing($: Engine, on: On, root: string, isInteractive = true) {
  const list = [{ ...todo('a1', 'Water the ferns'), isDone: true }, todo('b2', 'Buy stamps')]
  const disk = onDisk(...list)
  const seen = engine(on, disk, root)
  await start($, isInteractive)
  await prompt($)
  expect(seen.tools).toEqual([])
  expect(seen.opens).toEqual([])
  expect(seen.contexts).toEqual([[]])
  expect(await (await pane($)).find({ text: /ferns|stamps|For you/ })).toBeUndefined()
  expect(disk.get('todos')).toEqual(list)
}

test('off by default: no tool, section, or note', ($, on) => expectNothing($, on, DIR))
test('nothing in a session elsewhere', ON, ($, on) => expectNothing($, on, '/work/other'))
test('nothing in a subdirectory', ON, ($, on) => expectNothing($, on, `${DIR}/sub`))
test('nothing in a headless run', ON, ($, on) => expectNothing($, on, DIR, false))
