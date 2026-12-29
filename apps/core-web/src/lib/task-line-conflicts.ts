import { useSyncExternalStore } from 'react'
import type { DiscountMode } from '@/components/workshop/line-discount'

/** AUT-4067: the numbers a user types into a saved line. */
const NUMBER_FIELDS = ['qty', 'unitPrice', 'actualHours'] as const

export type LineConflictField = (typeof NUMBER_FIELDS)[number] | 'discount'

/** A value the user typed that was refused because somebody else had saved the lines in between. */
export interface LineConflict {
  lineId: string
  field: LineConflictField
  mine: number | null
  /** The kind of a discount: percent and EUR are one input. */
  mode?: DiscountMode
}

type ConflictLine = { id?: string; lineDiscountPercent?: number | null; lineDiscountAmount?: number | null } & Partial<
  Record<(typeof NUMBER_FIELDS)[number], number | null>
>

/** The discount of a line as the field shows it: a EUR amount counts before a percentage. */
export function lineDiscountOf(line: ConflictLine): { mode: DiscountMode; value: number } {
  if (line.lineDiscountAmount) return { mode: 'FLAT_AMOUNT', value: line.lineDiscountAmount }
  return { mode: 'PERCENTAGE', value: line.lineDiscountPercent ?? 0 }
}

function changedDiscount(before: ConflictLine, item: ConflictLine): LineConflict[] {
  const old = lineDiscountOf(before)
  const next = lineDiscountOf(item)
  if (old.value === next.value && (old.mode === next.mode || next.value === 0)) return []
  // A removed discount is named in the kind it had.
  return [{ lineId: item.id as string, field: 'discount', mine: next.value, mode: next.value ? next.mode : old.mode }]
}

const NONE: LineConflict[] = []
const conflicts = new Map<string, LineConflict[]>()
const listeners = new Set<() => void>()

/** The typed values that differ between two versions of the same lines; added and removed lines have none. */
export function changedLineValues(previous: ConflictLine[], next: ConflictLine[]): LineConflict[] {
  return next.flatMap((item) => {
    const before = item.id ? previous.find((candidate) => candidate.id === item.id) : undefined
    if (!before) return []
    const numbers = NUMBER_FIELDS.filter((field) => (before[field] ?? null) !== (item[field] ?? null)).map((field) => ({
      lineId: item.id as string,
      field,
      mine: item[field] ?? null,
    }))
    return [...numbers, ...changedDiscount(before, item)]
  })
}

export function sameInput(a: LineConflict, b: LineConflict): boolean {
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
