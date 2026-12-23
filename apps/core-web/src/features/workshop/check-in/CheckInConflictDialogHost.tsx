import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { RequestTimeoutError } from '@/api/request-timeout'
import { fetchWorkshopCheckInRecord, workshopCheckInKeys, type WorkshopCheckIn } from '@/api/workshop-check-in'
import { CheckInConflictDialog } from './CheckInConflictDialog'
import { draftFromCheckIn, type CheckInDraftSnapshot } from './check-in-draft'
import { describeWorkshopCheckInError } from './check-in-errors'
import type { useCheckInConflict } from './useCheckInConflict'
import type { useCheckInOffline } from './useCheckInOffline'

/** Longest wait for the server version while the dialog holds the page. */
export const CONFLICT_LOAD_LIMIT_MS = 10_000

type Props = {
  conflict: ReturnType<typeof useCheckInConflict>['conflict']
  orderId: string
  /** The server revision this page knows. */
  knownRevision: number
  localDraftRef: MutableRefObject<CheckInDraftSnapshot | null>
  replaceDraft: (draft: CheckInDraftSnapshot, revision: number) => void
  restoreLocalDraft: (draft: CheckInDraftSnapshot, baseRevision: number) => void
  /** The conflict stays unsolved: the shown draft must not be replaced or sent over the foreign change. */
  keepDraftUnsent: () => void
  offline: Pick<ReturnType<typeof useCheckInOffline>, 'discardLocalDraft'>
  /** Closes this conflict only, not one that came up meanwhile. */
  onClose: (conflictId: number) => void
}

/** Rejects when the browser goes offline or the limit is over; a later answer is ignored. */
function answerWhileOnline<T>(load: () => Promise<T>): Promise<T> {
  if (!navigator.onLine) return Promise.reject(new RequestTimeoutError())
  return new Promise<T>((resolve, reject) => {
    const giveUp = () => reject(new RequestTimeoutError())
    const timer = setTimeout(giveUp, CONFLICT_LOAD_LIMIT_MS)
    window.addEventListener('offline', giveUp)
    void load()
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timer)
        window.removeEventListener('offline', giveUp)
      })
  })
}

/**
 * The dialog stays until the draft is replaced: whatever is typed before that would be lost without a word.
 * Without an answer it lets the page go, and from then on nothing replaces the draft.
 */
export function CheckInConflictDialogHost({
  conflict,
  orderId,
  knownRevision,
  localDraftRef,
  replaceDraft,
  restoreLocalDraft,
  keepDraftUnsent,
  offline,
  onClose,
}: Props) {
  const conflictId = conflict?.id ?? null
  const queryClient = useQueryClient()
  const [resolvingId, setResolvingId] = useState<number | null>(null)
  const openIdRef = useRef(conflictId)
  useEffect(() => {
    openIdRef.current = conflictId
  }, [conflictId])

  /** The current server version; null when a newer conflict replaced this one. */
  const loadServerVersion = async (id: number): Promise<WorkshopCheckIn | null> => {
    const record = await answerWhileOnline(() => fetchWorkshopCheckInRecord(orderId))
    if (!record) throw new Error('check_in_missing')
    const queryKey = workshopCheckInKeys.record(orderId)
    await queryClient.cancelQueries({ queryKey })
    if (openIdRef.current !== id) return null
    queryClient.setQueryData(queryKey, record)
    replaceDraft(draftFromCheckIn(record), record.revision)
    return record
  }

  const takeServerVersion = async (id: number) => {
    try {
      const record = await loadServerVersion(id)
      if (!record) return
      localDraftRef.current = null
      await offline.discardLocalDraft()
    } catch (error: unknown) {
      if (openIdRef.current === id) keepDraftUnsent()
      toast.error(describeWorkshopCheckInError(error))
    }
  }

  /** The autosave sends the draft: it knows queued photos, lost answers and a further conflict. */
  const reapplyLocal = async (id: number) => {
    const snapshot = localDraftRef.current
    if (!snapshot) return
    const base = await loadServerVersion(id).then(
      (record) => record?.revision,
      () => knownRevision,
    )
    if (base !== undefined && openIdRef.current === id) restoreLocalDraft(snapshot, base)
  }

  const answer = async (resolve: (id: number) => Promise<void>) => {
    if (conflictId === null) return
    setResolvingId(conflictId)
    await resolve(conflictId)
    setResolvingId((current) => (current === conflictId ? null : current))
    onClose(conflictId)
  }

  return (
    <CheckInConflictDialog
      open={conflictId !== null}
      completedRemotely={conflict?.completedRemotely ?? false}
      resolving={conflictId !== null && resolvingId === conflictId}
      onKeepServer={() => void answer(takeServerVersion)}
      onReapplyLocal={() => void answer(reapplyLocal)}
      onDiscardLocal={() => void answer(takeServerVersion)}
    />
  )
}
