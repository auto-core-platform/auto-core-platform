import { useSyncExternalStore } from 'react'

/** The last rejected save per task, so the editor can show the reason at the field. */
const errors = new Map<string, string>()
/** The value the server refused, so the field can keep showing what was typed (only while the error stands). */
const refusedValues = new Map<string, { id: string; field: string; value: number | null }>()
/** The field the user last edited per task; silent, it only decides where an error shows. */
const lastEdits = new Map<string, { id: string; field: string } | null>()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

export function setTaskLineItemError(
  taskId: string,
  message: string | null,
  refused?: { id: string; field: string; value: number | null } | null,
): void {
  if (message === null) {
    refusedValues.delete(taskId)
    if (!errors.delete(taskId)) return
  } else {
    errors.set(taskId, message)
    if (refused) refusedValues.set(taskId, refused)
    else refusedValues.delete(taskId)
  }
  emit()
}

/** The refused value of one field while its error stands, else undefined. */
export function getRefusedLineValue(taskId: string, id: string, field: string): number | null | undefined {
  const refused = refusedValues.get(taskId)
  return refused && errors.has(taskId) && refused.id === id && refused.field === field ? refused.value : undefined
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

interface EditableFields {
  id?: string
  qty: number
  unitPrice: number
  actualHours?: number | null
}

/** The one field that differs between two saves of the same lines, or null for an added or removed line. */
export function detectLineEdit(
  previous: EditableFields[],
  next: EditableFields[],
): { id: string; field: string } | null {
  if (previous.length !== next.length) return null
  for (const item of next) {
    const before = previous.find((candidate) => candidate.id === item.id)
    if (!before || !item.id) continue
    for (const field of ['qty', 'unitPrice', 'actualHours'] as const) {
      if ((before[field] ?? null) !== (item[field] ?? null)) return { id: item.id, field }
    }
  }
  return null
}
