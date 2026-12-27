import { atom, update } from 'claude-code'
import type { EngineInterface, PromptOrigin } from 'claude-code'

import type { Todo, TodoState } from '../types'

// To-dos live under one key of $.store, which every session of the plugin
// shares, so they outlast /clear, a restart, and the session that added them.
// The atom mirrors that key so the pane redraws when it changes. register.tsx
// declares it too: a file may read only an atom it declares itself. It is null
// until first written, and again after /clear, which empties $.state.
const STORE_KEY = 'todos'
const todos = atom({ plugin: 'pins', key: 'todos' } as const, null as Todo[] | null)

// The model calls it as mcp__pins__todos.
export const TODO_SPEC = {
  name: 'todos',
  title: 'To-dos',
  description: [
    "The user's own to-do list, drawn at the top of their Pins pane. Use it for actions only the user can take.",
    'They tick items off there, or ignore them, and you get a note with their next prompt saying which, so they need',
    'not tell you. Ignored means set aside: they know about it and will handle it later in another place. It is not',
    'done and not declined; do not report it as either, and do not remind them of it here. Only they can ignore or',
    'restore a to-do.',
    '',
    'Actions: "add" (title, details), "update" (id, and the title or details to change), "complete" (id),',
    '"remove" (id), and "list" (no items; shows every to-do, its state, and its details).',
    'One call takes several items. If any item is invalid, nothing is changed.',
    '',
    'title is one short line. details is markdown: steps, commands, or text to paste. Put each command or text to',
    'copy in its own fenced code block, which gets a copy button. Remove done items once they are of no more use.',
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add', 'update', 'complete', 'remove', 'list'] },
      items: {
        type: 'array',
        description: 'The items to act on; leave out for "list".',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Required except for "add".' },
            title: { type: 'string', description: 'One short line. Required for "add".' },
            details: { type: 'string', description: 'Markdown.' },
          },
        },
      },
    },
    required: ['action'],
  },
  isDeferred: false,
} as const

// Several sessions may write the list at once, so a write lands only on the
// version it read, and is made again otherwise.
export async function changeTodos($: EngineInterface, fn: (list: Todo[]) => Todo[]) {
  for (let i = 0; i < 10; i++) {
    const held = await $.store.get(STORE_KEY, { isVersioned: true })
    const before = (held.value ?? []) as Todo[]
    const after = fn(before)
    if (after === before || (await $.store.set(STORE_KEY, after, { ifVersion: held.version })).isSet) {
      await update($, todos, () => after)
      return { before, after }
    }
  }
  throw new Error('The to-do list is busy; try again.')
}

export async function storedTodos($: EngineInterface): Promise<Todo[]> {
  return ((await $.store.get(STORE_KEY)) ?? []) as Todo[]
}

export function loadTodos($: EngineInterface) {
  return changeTodos($, list => list)
}

export function stateOf(t: Todo): TodoState {
  return t.isDone ? 'done' : t.isIgnored ? 'ignored' : 'open'
}

function toldStateOf(t: Todo): TodoState {
  return t.isDoneTold ? 'done' : t.isIgnoredTold ? 'ignored' : 'open'
}

// Sets a named state rather than flipping one, so a second press changes nothing.
export function setState($: EngineInterface, id: string, state: TodoState) {
  return changeTodos($, list =>
    list.some(t => t.id === id && stateOf(t) !== state)
      ? list.map(t =>
          t.id === id
            ? { ...t, isDone: state === 'done', isIgnored: state === 'ignored', updatedAt: Date.now() }
            : t,
        )
      : list,
  )
}

// True in a session started in `directory`, symbolic links resolved. An empty
// directory, the default, matches none.
export async function isTodoSession($: EngineInterface, directory: string): Promise<boolean> {
  let wanted = directory.trim()
  if (wanted === '') return false
  if (wanted === '~' || wanted.startsWith('~/')) wanted = `${(await $.env.get('HOME')) ?? ''}${wanted.slice(1)}`
  const real = async (path: string) => {
    const stat = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
    return (stat?.realPath ?? path).replace(/(.)\/+$/, '$1')
  }
  return (await real(wanted)) === (await real(await $.session.root()))
}

type Item = { id?: string; title?: string; details?: string }

function parseItems(action: string, raw: unknown): Item[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return `"${action}" needs at least one item in "items".`
  const items: Item[] = []
  for (const [i, value] of raw.entries()) {
    const at = `Item ${i + 1}`
    if (typeof value !== 'object' || value === null) return `${at} is not an object.`
    const { id, title, details } = value as Record<string, unknown>
    if (action !== 'add' && (typeof id !== 'string' || id === '')) return `${at} needs an "id".`
    if (title !== undefined && typeof title !== 'string') return `${at}: "title" must be a string.`
    if (details !== undefined && typeof details !== 'string') return `${at}: "details" must be a string.`
    const line = title?.replace(/\s+/g, ' ').trim()
    if (line === '' || (action === 'add' && line === undefined)) return `${at} needs a "title".`
    if (action === 'update' && line === undefined && details === undefined)
      return `${at} needs a "title" or "details" to change.`
    items.push({
      ...(action === 'add' ? {} : { id: id as string }),
      ...(line === undefined ? {} : { title: line }),
      ...(details === undefined ? {} : { details }),
    })
  }
  return items
}

function newId(taken: Todo[]): string {
  for (;;) {
    const id = Math.random().toString(36).slice(2, 8)
    if (id !== '' && !taken.some(t => t.id === id)) return id
  }
}

function apply(list: Todo[], action: string, items: Item[], now: number): Todo[] {
  if (action === 'add') {
    const out = [...list]
    for (const { title = '', details = '' } of items)
      out.push({ id: newId(out), title, details, createdAt: now, updatedAt: now, isDone: false, isDoneTold: false })
    return out
  }
  if (action === 'remove') return list.filter(t => !items.some(i => i.id === t.id))
  return list.map(t => {
    const mine = items.filter(i => i.id === t.id)
    if (mine.length === 0) return t
    if (action === 'complete') return { ...t, isDone: true, isDoneTold: true, updatedAt: now }
    return mine.reduce<Todo>((todo, { title, details }) => ({
      ...todo,
      title: title ?? todo.title,
      details: details ?? todo.details,
      updatedAt: now,
    }), t)
  })
}

const row = (t: Todo) => ({ id: t.id, title: t.title, state: stateOf(t) })

// Runs one call of the tool. An error is a call that changed nothing.
export async function runTodoTool(
  $: EngineInterface,
  input: { action?: unknown; items?: unknown },
): Promise<{ items: object[] } | { error: string }> {
  const action = input.action
  if (action === 'list') {
    const { after } = await loadTodos($)
    return {
      items: after.map(t => ({
        ...row(t),
        details: t.details,
        createdAt: new Date(t.createdAt).toISOString(),
        updatedAt: new Date(t.updatedAt).toISOString(),
      })),
    }
  }
  if (action !== 'add' && action !== 'update' && action !== 'complete' && action !== 'remove')
    return { error: 'Unknown "action": use add, update, complete, remove, or list.' }

  const items = parseItems(action, input.items)
  if (typeof items === 'string') return { error: items }

  let missing: string[] = []
  let ignored: string[] = []
  const { before, after } = await changeTodos($, list => {
    missing = action === 'add' ? [] : items.flatMap(i => (list.some(t => t.id === i.id) ? [] : [i.id ?? '']))
    // Completing one would pass off as done what the person only set aside.
    ignored = list
      .filter(t => action === 'complete' && stateOf(t) === 'ignored' && items.some(i => i.id === t.id))
      .map(t => t.id)
    return missing.length > 0 || ignored.length > 0 ? list : apply(list, action, items, Date.now())
  })
  if (missing.length > 0) return { error: `No to-do with id ${missing.join(', ')}. Nothing was changed.` }
  if (ignored.length > 0)
    return { error: `The user set aside ${ignored.join(', ')}; only they can restore it. Nothing was changed.` }

  if (action === 'add') return { items: after.slice(before.length).map(row) }
  const touched = (t: Todo) => items.some(i => i.id === t.id)
  return { items: (action === 'remove' ? before : after).filter(touched).map(row) }
}

// The person's own message, as opposed to a notification, a schedule, or
// another agent's.
export function isFromPerson(origin: PromptOrigin | undefined): boolean {
  return origin?.kind === 'composer' || origin?.kind === 'bridge'
}

const isUntold = (t: Todo) => stateOf(t) !== toldStateOf(t)

// Takes the changes of state the model has not been told of, marking them told,
// so no other prompt or session tells them again.
export async function takeUntold($: EngineInterface): Promise<Todo[]> {
  const { before } = await changeTodos($, list =>
    list.some(isUntold)
      ? list.map(t =>
          isUntold(t) ? { ...t, isDoneTold: stateOf(t) === 'done', isIgnoredTold: stateOf(t) === 'ignored' } : t,
        )
      : list,
  )
  return before.filter(isUntold)
}

// Puts them back when the prompt that carried them did not enter.
export async function giveBack($: EngineInterface, taken: Todo[]) {
  await changeTodos($, list =>
    list.map(t => {
      const was = taken.find(o => o.id === t.id)
      return was ? { ...t, isDoneTold: was.isDoneTold, isIgnoredTold: was.isIgnoredTold ?? false } : t
    }),
  )
}

export function noteOf(changed: Todo[]): string {
  const names = (list: Todo[]) => list.map(t => `${JSON.stringify(t.title)} (${t.id})`).join(', ')
  const now = (state: TodoState) => changed.filter(t => stateOf(t) === state)
  const ticked = now('done')
  const ignored = now('ignored')
  const unticked = now('open').filter(t => toldStateOf(t) === 'done')
  const restored = now('open').filter(t => toldStateOf(t) === 'ignored')
  return [
    'To-dos the user changed in the Pins pane since the last note.',
    ...(ticked.length > 0 ? [`Ticked as done: ${names(ticked)}.`] : []),
    ...(unticked.length > 0 ? [`Unticked, open again: ${names(unticked)}.`] : []),
    ...(ignored.length > 0
      ? [
          `Set aside with the ignore button: ${names(ignored)}.`,
          'The user knows about these and will handle them later in another place. They are not done and not declined:',
          'do not report them as either, and do not remind the user of them here.',
        ]
      : []),
    ...(restored.length > 0 ? [`Restored, no longer set aside and open again: ${names(restored)}.`] : []),
  ].join(' ')
}

// Details split at their fenced code blocks, each of which can be copied whole.
export type Part = { kind: 'text' | 'code'; text: string; lang: string }

export function parts(details: string): Part[] {
  const out: Part[] = []
  let lines: string[] = []
  let fence: { mark: string; indent: number; lang: string } | undefined
  const flush = () => {
    if (fence) out.push({ kind: 'code', text: lines.join('\n'), lang: fence.lang })
    else if (lines.join('').trim() !== '') out.push({ kind: 'text', text: lines.join('\n').trim(), lang: '' })
    lines = []
  }

  for (const line of details.replace(/\r\n/g, '\n').split('\n')) {
    const [, space = '', mark = '', info = ''] = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (!fence && mark !== '' && !(mark.startsWith('`') && info.includes('`'))) {
      flush()
      fence = { mark, indent: space.length, lang: info.trim().split(/\s+/)[0] ?? '' }
    } else if (fence && mark.startsWith(fence.mark) && info.trim() === '') {
      flush()
      fence = undefined
    } else {
      // Code fenced inside a list item is indented with it; that is not the code's.
      const lead = /^\s*/.exec(line)?.[0].length ?? 0
      lines.push(fence ? line.slice(Math.min(fence.indent, lead)) : line)
    }
  }
  flush()
  return out
}
