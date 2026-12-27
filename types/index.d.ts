// msgId: the transcript row the pin came from, for goto; absent when unknown.
export type Pin = { id: string; text: string; pinnedAt: number; isDone: boolean; msgId?: string }

// Done and ignored exclude each other; neither is open. isIgnored is absent in
// to-dos saved before 0.6.0. The two "Told" fields are what the model last heard
// of; they differ from the state after a press in the pane until a note tells it.
export type Todo = {
  id: string
  title: string
  details: string
  createdAt: number
  updatedAt: number
  isDone: boolean
  isDoneTold: boolean
  isIgnored?: boolean
  isIgnoredTold?: boolean
}

export type TodoState = 'open' | 'done' | 'ignored'

declare module 'claude-code' {
  interface PluginState {
    pins: { pins: Pin[]; chatChanges: number; isConfirmingClear: boolean; todos: Todo[] | null; isShowingIgnored: boolean }
  }
}
