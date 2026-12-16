import { useSyncExternalStore } from 'react'

/** The last rejected save per task, so the editor can show the reason at the field. */
const errors = new Map<string, string>()
/** The field the user last edited per task; silent, it only decides where an error shows. */
const lastEdits = new Map<string, { id: string; field: string } | null>()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

export function setTaskLineItemError(taskId: string, message: string | null): void {
  if (message === null) {
    if (!errors.delete(taskId)) return
  } else {
    errors.set(taskId, message)
  }
  emit()
}

export function useTaskLineItemError(taskId: string): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => errors.get(taskId) ?? null,
  )
}

export function markTaskLineItemEdit(taskId: string, edit: { id: string; field: string } | null): void {
  lastEdits.set(taskId, edit)
}

export function getTaskLineItemEdit(taskId: string): { id: string; field: string } | null {
  return lastEdits.get(taskId) ?? null
}
