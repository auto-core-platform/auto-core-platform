import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  fetchWorkshopCheckInRecord,
  useUpdateWorkshopCheckInInspection,
  useWorkshopCheckIn,
  useWorkshopCheckInInspection,
  type WorkshopCheckIn,
  type WorkshopCheckInInspection,
  workshopCheckInKeys,
} from '@/api/workshop-check-in'
import { useOnBackOnline } from '@/hooks/useOnlineStatus'
import {
  addChecklistAnswers,
  dropSentAnswers,
  reconcileChecklistAnswers,
  toChecklistItems,
} from './check-in-checklist'
import { resolveWorkshopCheckInErrorCode } from './check-in-errors'
import {
  loadCheckInChecklistAnswers,
  saveCheckInChecklistAnswers,
  type CheckInChecklistAnswers,
} from './check-in-offline-store'
import type { CheckInOfflineScope } from './check-in-offline-scope'
import { isUnanswered, type CheckInSendTurn } from './check-in-send'

const UNSENT_RETRY_MS = 10_000

type Options = {
  orderId: string
  turn: CheckInSendTurn
  scope: CheckInOfflineScope | null
}

/** A rejection that sending again cannot change. Anything temporary keeps the answers on the device. */
function isFinalRejection(error: unknown): boolean {
  if (resolveWorkshopCheckInErrorCode(error) === 'CHECK_IN_COMPLETED') return true
  const status = (error as { status?: number } | null)?.status ?? 0
  return status >= 400 && status < 500 && ![401, 408, 409, 429].includes(status)
}

type StoredAnswers = NonNullable<Awaited<ReturnType<typeof loadCheckInChecklistAnswers>>>

/** Reads the answers kept on the device, once per check-in scope. */
function useStoredChecklistAnswers(scope: CheckInOfflineScope | null, onStored: (stored: StoredAnswers) => void) {
  const scopeRef = useRef(scope)
  const onStoredRef = useRef(onStored)
  useEffect(() => {
    scopeRef.current = scope
    onStoredRef.current = onStored
  })

  const scopeKey = scope ? Object.values(scope).join('/') : null
  useEffect(() => {
    if (!scopeKey || !scopeRef.current) return
    void loadCheckInChecklistAnswers(scopeRef.current).then((stored) => {
      if (stored) onStoredRef.current(stored)
    })
  }, [scopeKey])
}

/**
 * Reception checklist answers: kept on the device while the server cannot be reached and sent in turn with the
 * draft and the photos (AUT-3901).
 */
export function useCheckInChecklistSync({ orderId, turn, scope }: Options) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const checkInQuery = useWorkshopCheckIn(orderId)
  const inspectionQuery = useWorkshopCheckInInspection(orderId, Boolean(checkInQuery.data?.inspection_id))
  const update = useUpdateWorkshopCheckInInspection()
  const [answers, setAnswers] = useState<CheckInChecklistAnswers>({})
  const answersRef = useRef(answers)
  /** Set while answers wait for the network: the revision they were given on. */
  const baseRef = useRef<number | null>(null)
  /** Batches sent without a reply: the server may hold any of them. */
  const unansweredRef = useRef<CheckInChecklistAnswers[]>([])
  /** Items whose last answer the server does not take. */
  const refusedRef = useRef(new Set<string>())
  const waitingRef = useRef<Array<{ id: string; resolve: (saved: boolean) => void }>>([])

  const knownRevision = () =>
    queryClient.getQueryData<WorkshopCheckIn | null>(workshopCheckInKeys.record(orderId))?.revision ??
    checkInQuery.data?.revision ??
    1

  const store = (next: CheckInChecklistAnswers) => {
    answersRef.current = next
    const settled = waitingRef.current.filter(({ id }) => !next[id])
    waitingRef.current = waitingRef.current.filter(({ id }) => next[id])
    settled.forEach(({ id, resolve }) => resolve(!refusedRef.current.has(id)))
    setAnswers(next)
    if (scope) void saveCheckInChecklistAnswers(scope, next, baseRef.current ?? knownRevision())
  }

  const keepForLater = (error?: unknown) => {
    // A server error is named once, not on every retry.
    if (error && !isUnanswered(error) && baseRef.current === null) toast.error(t('checkIn.inspection.saveError'))
    baseRef.current ??= knownRevision()
    store(answersRef.current)
    return false
  }

  const send = async (batch: CheckInChecklistAnswers, revision: number) => {
    try {
      await update.mutateAsync({ orderId, expectedRevision: revision, items: toChecklistItems(batch) })
    } catch (error: unknown) {
      if (isUnanswered(error)) unansweredRef.current.push(batch)
      throw error
    }
    unansweredRef.current = []
    turn.noteRevision(revision)
    baseRef.current = null
    store(dropSentAnswers(answersRef.current, batch))
  }

  /** The answers met a newer revision: resend what nobody else touched, report the rest. */
  const resend = async (batch: CheckInChecklistAnswers, sentFrom: number) => {
    const [record, inspection] = await Promise.all([
      fetchWorkshopCheckInRecord(orderId),
      inspectionQuery.refetch().then((result) => result.data as WorkshopCheckInInspection | undefined),
    ])
    if (!record || !inspection) throw new TypeError('Failed to fetch')
    const { applied, open, overruled } = reconcileChecklistAnswers(batch, inspection.items, unansweredRef.current)
    if (Object.keys(applied).length && record.revision === turn.revision(sentFrom + 1)) turn.noteRevision(sentFrom)
    Object.keys(overruled).forEach((id) => refusedRef.current.add(id))
    store(dropSentAnswers(answersRef.current, { ...applied, ...overruled }))
    if (Object.keys(overruled).length) toast.error(t('checkIn.inspection.saveError'))
    if (Object.keys(open).length) await send(open, record.revision)
    baseRef.current = null
    await checkInQuery.refetch()
  }

  /** Resolves false while answers still wait for the server. */
  const flush = (): Promise<boolean> => {
    if (Object.keys(answersRef.current).length === 0) return Promise.resolve(true)
    if (!navigator.onLine) return Promise.resolve(keepForLater())
    // On the device before the request, so a reload while it hangs keeps them.
    store(answersRef.current)
    return turn.run(async () => {
      const batch = answersRef.current
      if (Object.keys(batch).length === 0) return true
      const revision = turn.revision(baseRef.current ?? knownRevision())
      try {
        try {
          await send(batch, revision)
        } catch (error: unknown) {
          if (resolveWorkshopCheckInErrorCode(error) !== 'CHECK_IN_CONFLICT') throw error
          await resend(batch, revision)
        }
        return true
      } catch (error: unknown) {
        if (!isFinalRejection(error)) return keepForLater(error)
        baseRef.current = null
        Object.keys(batch).forEach((id) => refusedRef.current.add(id))
        store(dropSentAnswers(answersRef.current, batch))
        toast.error(t('checkIn.inspection.saveError'))
        return false
      }
    })
  }

  const flushRef = useRef(flush)
  useEffect(() => {
    flushRef.current = flush
  })
  useOnBackOnline(() => void flushRef.current(), UNSENT_RETRY_MS)

  useStoredChecklistAnswers(scope, (stored) => {
    baseRef.current = stored.serverBaseRevision
    answersRef.current = { ...stored.answers, ...answersRef.current }
    setAnswers(answersRef.current)
    void flushRef.current()
  })

  const save = useCallback(
    async (answered: Array<{ id: string; passed?: boolean; notes?: string }>, serverItems: WorkshopCheckInInspection['items']) => {
      answered.forEach(({ id }) => refusedRef.current.delete(id))
      answersRef.current = addChecklistAnswers(answersRef.current, answered, serverItems)
      setAnswers(answersRef.current)
      await flushRef.current()
    },
    [],
  )

  /** Once the item's answer is no longer waiting on this device: whether the server took it. */
  const settled = useCallback(
    (id: string) =>
      answersRef.current[id]
        ? new Promise<boolean>((resolve) => waitingRef.current.push({ id, resolve }))
        : Promise.resolve(!refusedRef.current.has(id)),
    [],
  )

  return { answers, save, settled, flush, saving: update.isPending }
}

export type CheckInChecklistSync = ReturnType<typeof useCheckInChecklistSync>

export const CheckInChecklistContext = createContext<CheckInChecklistSync | null>(null)
