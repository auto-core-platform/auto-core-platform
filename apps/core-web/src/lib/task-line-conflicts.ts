import { useSyncExternalStore } from 'react'

/** AUT-4067: the numbers a user types into a saved line. */
const CONFLICT_FIELDS = ['qty', 'unitPrice', 'actualHours', 'lineDiscountPercent', 'lineDiscountAmount'] as const

export type LineConflictField = (typeof CONFLICT_FIELDS)[number]

/** A value the user typed that was refused because somebody else had saved the lines in between. */
export interface LineConflict {
  lineId: string
  field: LineConflictField
  mine: number | null
}

type ConflictLine = { id?: string } & Partial<Record<LineConflictField, number | null>>

const NONE: LineConflict[] = []
const conflicts = new Map<string, LineConflict[]>()
const listeners = new Set<() => void>()

/** The typed values that differ between two versions of the same lines; added and removed lines have none. */
export function changedLineValues(previous: ConflictLine[], next: ConflictLine[]): LineConflict[] {
  return next.flatMap((item) => {
    const before = item.id ? previous.find((candidate) => candidate.id === item.id) : undefined
    if (!before) return []
    return CONFLICT_FIELDS.filter((field) => (before[field] ?? null) !== (item[field] ?? null)).map((field) => ({
      lineId: item.id as string,
      field,
      mine: item[field] ?? null,
    }))
  })
}

function sameInput(a: LineConflict, b: LineConflict): boolean {
  return a.lineId === b.lineId && a.field === b.field
}

function store(taskId: string, next: LineConflict[]): void {
  if (next.length > 0) conflicts.set(taskId, next)
  else if (!conflicts.delete(taskId)) return
  listeners.forEach((listener) => listener())
}

export function addTaskLineConflicts(taskId: string, added: LineConflict[]): void {
  const kept = (conflicts.get(taskId) ?? NONE).filter((old) => !added.some((entry) => sameInput(entry, old)))
  store(taskId, [...kept, ...added])
}

/** Drops the entries of these inputs: the user decided, or typed the field again. */
export function removeTaskLineConflicts(taskId: string, removed: LineConflict[]): void {
  const current = conflicts.get(taskId) ?? NONE
  const next = current.filter((old) => !removed.some((entry) => sameInput(entry, old)))
  if (next.length !== current.length) store(taskId, next)
}

export function clearTaskLineConflicts(taskId: string): void {
  store(taskId, NONE)
}

export function useTaskLineConflicts(taskId: string): LineConflict[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => conflicts.get(taskId) ?? NONE,
  )
}
