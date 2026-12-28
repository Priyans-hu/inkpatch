import { useSyncExternalStore } from 'react'
import type { Doc, Mark, Mode, Picture, Target } from '@/types'

export interface State {
  doc: Doc | null
  zoom: number
  mode: Mode
  target: Target | null // text being edited or added
  picked: { page: number; id: number } | null // selected box or image
  picture: Picture | null
  marks: Mark[]
  find: string
  matchCase: boolean
  boxStyle: { color: string; width: number; fillOn: boolean; fill: string }
  dirty: boolean
  toolsOpen: boolean
  ask: { title: string; body?: string; password?: boolean; confirm?: string; done: (value: string | null) => void } | null
}

let state: State = {
  doc: null, zoom: 1.4, mode: null, target: null, picked: null, picture: null, marks: [],
  find: '', matchCase: false, boxStyle: { color: '#e5484d', width: 1.5, fillOn: false, fill: '#ffd60a' },
  dirty: false, toolsOpen: false, ask: null,
}
const listeners = new Set<() => void>()

export const get = () => state
export function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
/** The selector must return a stored value or a primitive, never a new object. */
export const useStore = <T,>(select: (s: State) => T) => useSyncExternalStore(subscribe, () => select(state))
