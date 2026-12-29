import { useCallback, useState, useSyncExternalStore } from 'react'
import { getClientSessionGeneration } from '@/auth/client-session-reset'

const kept = new Map<string, unknown[]>()
const listeners = new Set<() => void>()
const NONE: never[] = []

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * The refused saves of an editor. With a `keepKey` they stay outside the component, so the own values are still there
 * when the page was left and opened again (AUT-4035); those of an earlier user or tenant are never returned.
 */
export function useFailureList<T>(keepKey?: string): [T[], (update: (current: T[]) => T[]) => void] {
  const storeKey = keepKey === undefined ? undefined : `${getClientSessionGeneration()}:${keepKey}`
  const [local, setLocal] = useState<T[]>(NONE)
  const snapshot = () => (storeKey === undefined ? NONE : ((kept.get(storeKey) as T[] | undefined) ?? NONE))
  const stored = useSyncExternalStore(subscribe, snapshot, snapshot)

  const update = useCallback(
    (change: (current: T[]) => T[]) => {
      if (storeKey === undefined) return setLocal(change)
      kept.set(storeKey, change((kept.get(storeKey) as T[] | undefined) ?? NONE))
      for (const listener of listeners) listener()
    },
    [storeKey],
  )

  return [storeKey === undefined ? local : stored, update]
}
