import { useSyncExternalStore } from 'react'
import { getClientSessionGeneration } from '@/auth/client-session-reset'
import type { OrderFieldConflict } from './order-field-conflict'

/**
 * Refused saves waiting for a decision, kept outside the order page: the 409 can arrive after the user has left it
 * (AUT-4018). Entries of an earlier user or tenant are never returned.
 */
type Entry = OrderFieldConflict & { orderId: string; generation: number }

let entries: Entry[] = []
const listeners = new Set<() => void>()
const openViews = new Map<string, number>()

function replace(next: Entry[]): void {
  entries = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const snapshot = () => entries

/** Which value of an order a refused save belongs to. */
type ConflictKey = Pick<OrderFieldConflict, 'field' | 'taskId'>

const isSame = (entry: Entry, orderId: string, key: ConflictKey) =>
  entry.orderId === orderId &&
  entry.field === key.field &&
  entry.taskId === key.taskId &&
  entry.generation === getClientSessionGeneration()

/** A second refusal of a field keeps the first starting value, so merging keeps what both own edits added. */
export function addOrderFieldConflict(orderId: string, conflict: OrderFieldConflict): void {
  const earlier = entries.find((entry) => isSame(entry, orderId, conflict))
  const next = { ...conflict, base: earlier ? earlier.base : conflict.base, orderId, generation: getClientSessionGeneration() }
  replace([...entries.filter((entry) => entry !== earlier), next])
}

export function removeOrderFieldConflict(orderId: string, key: ConflictKey): void {
  replace(entries.filter((entry) => !isSame(entry, orderId, key)))
}

/** Marks the order's page as open until the returned function runs. */
export function openOrderConflictView(orderId: string): () => void {
  openViews.set(orderId, (openViews.get(orderId) ?? 0) + 1)
  return () => void openViews.set(orderId, (openViews.get(orderId) ?? 1) - 1)
}

export function isOrderOnScreen(orderId: string): boolean {
  return (openViews.get(orderId) ?? 0) > 0
}

export function useStoredOrderFieldConflicts(orderId: string): OrderFieldConflict[] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot)
  return all
    .filter((entry) => entry.orderId === orderId && entry.generation === getClientSessionGeneration())
    .map(({ field, taskId, base, mine, theirs }) => ({ field, taskId, base, mine, theirs }))
}
