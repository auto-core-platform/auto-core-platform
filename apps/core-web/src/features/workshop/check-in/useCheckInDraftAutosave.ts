import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useUpdateWorkshopCheckInDraft,
  type WorkshopCheckIn,
} from '@/api/workshop-check-in'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { useOnBackOnline } from '@/hooks/useOnlineStatus'
import {
  describeWorkshopCheckInError,
  resolveWorkshopCheckInErrorCode,
} from './check-in-errors'
import {
  type CheckInOrderPrefill,
  snapshotsEqual,
  type CheckInDraftSnapshot,
} from './check-in-draft'
import { useCheckInDraftHydration } from './useCheckInDraftHydration'
import { isQuotaExceededError } from './check-in-offline-quota'
import {
  createCheckInSendTurn,
  sendCheckInDraft,
  type CheckInSendTurn,
  type UnansweredDraft,
} from './check-in-send'

const UNSENT_RETRY_MS = 10_000

type Options = {
  orderId: string
  record: WorkshopCheckIn | null | undefined
  readOnly: boolean
  onRevisionConflict?: () => Promise<WorkshopCheckIn | null | undefined>
  persistDraftLocally?: (
    snapshot: CheckInDraftSnapshot,
    dirty: boolean,
    announce?: boolean,
    /** Set while the server lacks the draft: the revision it was typed on. */
    baseRevision?: number,
  ) => Promise<void>
  onServerDraftSaved?: (snapshot: CheckInDraftSnapshot) => Promise<void>
  orderPrefill?: CheckInOrderPrefill
  /** Shared with the photo queue so both send one at a time. */
  sendTurn?: CheckInSendTurn
  /** Photos still queued for upload; damage markers are sent without them until they are on the server. */
  pendingMediaIds?: () => Promise<string[]>
}

type PersistDraft = Options['persistDraftLocally']

/** Stores the draft on the device before it is sent. */
async function persistBeforeSend(persist: PersistDraft, snapshot: CheckInDraftSnapshot, baseRevision?: number) {
  try {
    await persist?.(snapshot, true, false, baseRevision)
  } catch (persistError: unknown) {
    if (isQuotaExceededError(persistError)) {
      throw Object.assign(new Error('quota_exceeded'), {
        code: 'CHECK_IN_OFFLINE_QUOTA',
      })
    }
    throw persistError
  }
}

async function persistAfterFailure(persist: PersistDraft, snapshot: CheckInDraftSnapshot, baseRevision?: number) {
  try {
    await persist?.(snapshot, true, true, baseRevision)
  } catch {
    // Keep the original server/network error for conflict handling.
  }
}

export function useCheckInDraftAutosave({
  orderId,
  record,
  readOnly,
  onRevisionConflict,
  persistDraftLocally,
  onServerDraftSaved,
  orderPrefill,
  sendTurn,
  pendingMediaIds,
}: Options) {
  const { t } = useTranslation('workshop')
  const updateDraft = useUpdateWorkshopCheckInDraft()
  const updateDraftRef = useRef(updateDraft)
  const pendingMediaIdsRef = useRef(pendingMediaIds)
  const onServerDraftSavedRef = useRef(onServerDraftSaved)
  const persistDraftLocallyRef = useRef(persistDraftLocally)
  const readOnlyRef = useRef(readOnly)
  const [draft, setDraft] = useState<CheckInDraftSnapshot | null>(null)
  const lastSavedRef = useRef<CheckInDraftSnapshot | null>(null)
  const revisionRef = useRef(1)
  const [turn] = useState(() => sendTurn ?? createCheckInSendTurn())
  const unansweredRef = useRef<UnansweredDraft[]>([])
  // Set while the server lacks the draft. A refetch must not move its base, or a foreign change is overwritten.
  const unsentRef = useRef<{ baseRevision: number } | null>(null)
  const hydrateFromServerRef = useRef(false)
  const recordRef = useRef(record)
  const onRevisionConflictRef = useRef(onRevisionConflict)

  useEffect(() => {
    updateDraftRef.current = updateDraft
    pendingMediaIdsRef.current = pendingMediaIds
    onServerDraftSavedRef.current = onServerDraftSaved
    persistDraftLocallyRef.current = persistDraftLocally
    readOnlyRef.current = readOnly
    recordRef.current = record
    onRevisionConflictRef.current = onRevisionConflict
  }, [
    onRevisionConflict,
    onServerDraftSaved,
    pendingMediaIds,
    persistDraftLocally,
    readOnly,
    record,
    updateDraft,
  ])

  const shouldSaveSnapshot = useCallback((snapshot: CheckInDraftSnapshot) => {
    return (
      unsentRef.current !== null ||
      !lastSavedRef.current ||
      !snapshotsEqual(lastSavedRef.current, snapshot)
    )
  }, [])

  /** The server took `sent`; a draft with links it could not take yet stays unsent on top of it. */
  const rememberSaved = useCallback(
    async (snapshot: CheckInDraftSnapshot, sent: CheckInDraftSnapshot, revision: number) => {
      revisionRef.current = revision
      lastSavedRef.current = sent
      if (sent !== snapshot) {
        unsentRef.current = { baseRevision: revision }
        await persistDraftLocallyRef.current?.(snapshot, true, true, revision)
        return
      }
      unsentRef.current = null
      await onServerDraftSavedRef.current?.(snapshot)
    },
    [],
  )

  const save = useCallback(
    async (snapshot: CheckInDraftSnapshot, signal: AbortSignal) => {
      if (readOnlyRef.current || !recordRef.current || !shouldSaveSnapshot(snapshot)) {
        return
      }
      await persistBeforeSend(persistDraftLocallyRef.current, snapshot, unsentRef.current?.baseRevision)
      let sent = snapshot
      try {
        const result = await sendCheckInDraft({
          orderId,
          snapshot,
          signal,
          turn,
          knownRevision: () => unsentRef.current?.baseRevision ?? revisionRef.current,
          baseline: () => lastSavedRef.current,
          unansweredRef,
          pendingMediaIds: pendingMediaIdsRef.current,
          onOutgoing: (outgoing) => {
            sent = outgoing
          },
          send: (input) => updateDraftRef.current.mutateAsync(input),
        })
        if (result === 'unsent') {
          unsentRef.current ??= { baseRevision: revisionRef.current }
          await persistDraftLocallyRef.current?.(snapshot, true, true, unsentRef.current.baseRevision)
          return
        }
        if (result === 'superseded' || signal.aborted) {
          return
        }
        await rememberSaved(snapshot, sent, result.revision)
      } catch (error: unknown) {
        await persistAfterFailure(persistDraftLocallyRef.current, snapshot, unsentRef.current?.baseRevision)
        throw error
      }
    },
    [orderId, rememberSaved, shouldSaveSnapshot, turn],
  )

  const debouncedSaveHelpersRef = useRef({
    clearPendingSave: () => {},
    abortInFlightSave: () => {},
  })

  const handleSaveError = useCallback(
    (error: unknown) => {
      const offlineQuotaCode =
        (error &&
          typeof error === 'object' &&
          'code' in error &&
          (error as { code?: string }).code === 'CHECK_IN_OFFLINE_QUOTA') ||
        isQuotaExceededError(error)
      if (offlineQuotaCode) {
        toast.error(t('checkIn.offline.quotaExceeded'))
        return
      }
      const message = describeWorkshopCheckInError(error)
      toast.error(message)
      const code = resolveWorkshopCheckInErrorCode(error)
      if (code === 'CHECK_IN_CONFLICT') {
        debouncedSaveHelpersRef.current.clearPendingSave()
        debouncedSaveHelpersRef.current.abortInFlightSave()
        hydrateFromServerRef.current = true
        unsentRef.current = null
        unansweredRef.current = []
        void onRevisionConflictRef.current?.()
      }
      if (code === 'CHECK_IN_COMPLETED') {
        void onRevisionConflictRef.current?.()
      }
    },
    [t],
  )

  const { saveStatus, triggerAutoSave, clearPendingSave, abortInFlightSave, hasPendingSave } =
    useDebouncedAutoSave({
      enabled: Boolean(record) && !readOnly,
      save,
      shouldSave: shouldSaveSnapshot,
      onError: handleSaveError,
    })

  useEffect(() => {
    debouncedSaveHelpersRef.current = {
      clearPendingSave,
      abortInFlightSave,
    }
  }, [abortInFlightSave, clearPendingSave])

  useCheckInDraftHydration({
    record,
    readOnly,
    orderPrefill,
    lastSavedRef,
    revisionRef,
    hydrateFromServerRef,
    setDraft,
    triggerAutoSave,
  })

  const latestDraftRef = useRef(draft)
  useEffect(() => {
    latestDraftRef.current = draft
  }, [draft])

  const sendUnsent = useCallback(() => {
    if (unsentRef.current && latestDraftRef.current) {
      void triggerAutoSave(latestDraftRef.current, { immediate: true })
    }
  }, [triggerAutoSave])
  // A tick must not abort a save that is still running.
  useOnBackOnline(() => {
    if (!hasPendingSave()) sendUnsent()
  }, UNSENT_RETRY_MS)

  const patchDraft = useCallback(
    (patch: Partial<CheckInDraftSnapshot>) => {
      setDraft((current) => {
        if (!current) {
          return current
        }
        const next = { ...current, ...patch }
        void persistDraftLocallyRef.current?.(next, true, false, unsentRef.current?.baseRevision)
        triggerAutoSave(next)
        return next
      })
    },
    [triggerAutoSave],
  )

  const patchCondition = useCallback(
    (patch: Partial<CheckInDraftSnapshot['condition']>) => {
      setDraft((current) => {
        if (!current) {
          return current
        }
        const next = {
          ...current,
          condition: { ...current.condition, ...patch },
        }
        void persistDraftLocallyRef.current?.(next, true, false, unsentRef.current?.baseRevision)
        triggerAutoSave(next)
        return next
      })
    },
    [triggerAutoSave],
  )

  const flushBeforeNavigate = useCallback(async () => {
    if (!draft || readOnly) {
      return revisionRef.current
    }
    await triggerAutoSave(draft, { immediate: true })
    // Undefined: the server does not hold this draft yet.
    return unsentRef.current ? undefined : turn.revision(revisionRef.current)
  }, [draft, readOnly, triggerAutoSave, turn])

  const replaceDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, revision?: number) => {
      if (typeof revision === 'number') {
        revisionRef.current = revision
      }
      lastSavedRef.current = snapshot
      unsentRef.current = null
      unansweredRef.current = []
      setDraft(snapshot)
    },
    [],
  )

  /** A draft stored on the device that the server lacks: keep it unsent and send it (AUT-3901). */
  const restoreLocalDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, baseRevision: number) => {
      unsentRef.current = { baseRevision }
      setDraft(snapshot)
      void triggerAutoSave(snapshot, { immediate: true })
    },
    [triggerAutoSave],
  )

  return {
    draft,
    setDraft,
    replaceDraft,
    restoreLocalDraft,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    sendUnsent,
    readOnlyMessage: readOnly ? t('checkIn.completedBanner') : null,
  }
}
