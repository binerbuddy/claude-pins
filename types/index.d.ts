// msgId: the transcript row the pin came from, for goto; absent when unknown.
export type Pin = { id: string; text: string; pinnedAt: number; isDone: boolean; msgId?: string }

// isDoneTold: the isDone the model last heard of; the two differ after a tick
// or untick in the pane until a note carries it.
export type Todo = {
  id: string
  title: string
  details: string
  createdAt: number
  updatedAt: number
  isDone: boolean
  isDoneTold: boolean
}

declare module 'claude-code' {
  interface PluginState {
    pins: { pins: Pin[]; isConfirmingClear: boolean; todos: Todo[] | null }
  }
}
