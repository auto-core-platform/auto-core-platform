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
  /** Called after a stale-revision (409) save, once the record has been refreshed. */
  onRevisionConflict?: () => void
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
export function useCheckInChecklistSync({ orderId, turn, scope, onRevisionConflict }: Options) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const checkInQuery = useWorkshopCheckIn(orderId)
  const inspectionQuery = useWorkshopCheckInInspection(orderId, Boolean(checkInQuery.data?.inspection_id))
  const update = useUpdateWorkshopCheckInInspection()
  const [answers, setAnswers] = useState<CheckInChecklistAnswers>({})
  const answersRef = useRef(answers)
  /** Set while answers wait for the network: the revision they were given on. */
  const baseRef = useRef<number | null>(null)

  const knownRevision = () =>
    queryClient.getQueryData<WorkshopCheckIn | null>(workshopCheckInKeys.record(orderId))?.revision ??
    checkInQuery.data?.revision ??
    1

  const store = (next: CheckInChecklistAnswers) => {
    answersRef.current = next
    setAnswers(next)
    if (scope) void saveCheckInChecklistAnswers(scope, next, baseRef.current ?? knownRevision())
  }

  const keepForLater = () => {
    baseRef.current ??= knownRevision()
    store(answersRef.current)
    return false
  }

  const send = async (batch: CheckInChecklistAnswers, revision: number) => {
    await update.mutateAsync({ orderId, expectedRevision: revision, items: toChecklistItems(batch) })
    turn.noteRevision(revision)
    baseRef.current = null
    store(dropSentAnswers(answersRef.current, batch))
  }

  const refuse = async (batch: CheckInChecklistAnswers) => {
    baseRef.current = null
    store(dropSentAnswers(answersRef.current, batch))
    await Promise.all([checkInQuery.refetch(), inspectionQuery.refetch()])
    onRevisionConflict?.()
  }

  /** Queued answers met a newer revision: resend what nobody else touched, report the rest. */
  const resend = async (batch: CheckInChecklistAnswers, sentFrom: number) => {
    const [record, inspection] = await Promise.all([
      fetchWorkshopCheckInRecord(orderId),
      inspectionQuery.refetch().then((result) => result.data as WorkshopCheckInInspection | undefined),
    ])
    if (!record || !inspection) throw new TypeError('Failed to fetch')
    const { applied, open, overruled } = reconcileChecklistAnswers(batch, inspection.items)
    if (Object.keys(applied).length && record.revision === turn.revision(sentFrom + 1)) turn.noteRevision(sentFrom)
    store(dropSentAnswers(answersRef.current, { ...applied, ...overruled }))
    if (Object.keys(overruled).length) {
      toast.error(t('checkIn.inspection.saveError'))
      onRevisionConflict?.()
    }
    if (Object.keys(open).length) await send(open, record.revision)
    baseRef.current = null
    await checkInQuery.refetch()
  }

  /** Resolves false while answers still wait for the server. */
  const flush = (): Promise<boolean> => {
    if (Object.keys(answersRef.current).length === 0) return Promise.resolve(true)
    if (!navigator.onLine) return Promise.resolve(keepForLater())
    return turn.run(async () => {
      const batch = answersRef.current
      if (Object.keys(batch).length === 0) return true
      const queued = baseRef.current !== null
      const revision = turn.revision(baseRef.current ?? knownRevision())
      try {
        try {
          await send(batch, revision)
        } catch (error: unknown) {
          if (resolveWorkshopCheckInErrorCode(error) !== 'CHECK_IN_CONFLICT') throw error
          if (queued) await resend(batch, revision)
          else await refuse(batch)
        }
      } catch (error: unknown) {
        if (isUnanswered(error)) return keepForLater()
        baseRef.current = null
        store(dropSentAnswers(answersRef.current, batch))
        toast.error(t('checkIn.inspection.saveError'))
      }
      return true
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
      answersRef.current = addChecklistAnswers(answersRef.current, answered, serverItems)
      setAnswers(answersRef.current)
      await flushRef.current()
    },
    [],
  )

  return { answers, save, flush, saving: update.isPending }
}

export type CheckInChecklistSync = ReturnType<typeof useCheckInChecklistSync>

export const CheckInChecklistContext = createContext<CheckInChecklistSync | null>(null)
