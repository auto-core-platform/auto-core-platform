import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useOptionalAuth } from '@/auth/AuthProvider'
import { useWriteInventoryCountEntry } from '@/api/inventory-counts'
import { useBeforeUnloadGuard } from '@/hooks/useBeforeUnloadGuard'
import { getErrorMessage } from '@/lib/error-utils'
import { createCountEntryQueue, type CountEntryDraft, type CountEntryQueue, type CountEntrySend } from './inventory-count-entry-queue'

const RESEND_EVERY_MS = 10_000

/** One queue per user and count, shared by remounts so an in-flight send is not started a second time. */
const queues = new Map<string, CountEntryQueue>()

function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener)
      window.addEventListener('offline', listener)
      return () => {
        window.removeEventListener('online', listener)
        window.removeEventListener('offline', listener)
      }
    },
    () => navigator.onLine,
  )
}

/** The entries of one count that the server does not have yet; resends them while the page is open. */
export function useInventoryCountEntryQueue(countId: string) {
  const { t } = useTranslation('inventory')
  const userId = useOptionalAuth()?.user?.uid ?? 'anonymous'
  const { mutateAsync } = useWriteInventoryCountEntry(countId)
  const send = useCallback<CountEntrySend>((request) => mutateAsync(request), [mutateAsync])
  const queue = useMemo(() => {
    const key = `acp:inventory-count-queue:${userId}:${countId}`
    const existing = queues.get(key)
    if (existing) return existing
    const created = createCountEntryQueue(key, (error) => getErrorMessage(error, t('inventoryCounts.errors.entryFailed')))
    queues.set(key, created)
    return created
  }, [userId, countId, t])
  const state = useSyncExternalStore(queue.subscribe, queue.getSnapshot)
  const online = useOnline()
  const hasWaiting = state.items.some((item) => !item.error)

  useEffect(() => {
    if (!online || !hasWaiting) return
    void queue.flush(send)
    const timer = window.setInterval(() => void queue.flush(send), RESEND_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [online, hasWaiting, queue, send])

  useEffect(() => {
    const handleOnline = () => queue.reconnected(send)
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [queue, send])

  // Entries that could not be stored on the device only live as long as the page.
  useBeforeUnloadGuard(!state.persisted && state.items.length > 0)

  const submit = useCallback((draft: CountEntryDraft) => queue.submit(draft, send), [queue, send])
  return { items: state.items, offline: !online || state.unreachable, submit, discard: queue.discard }
}
