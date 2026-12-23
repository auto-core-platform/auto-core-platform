import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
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
  type CheckInVehicleValues,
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

/** Marks the snapshot as on its way, so the hydration can tell its own write from a correction. */
async function sendTracked<T>(
  inFlightRef: MutableRefObject<CheckInDraftSnapshot | null>,
  snapshot: CheckInDraftSnapshot,
  send: () => Promise<T>,
): Promise<T> {
  inFlightRef.current = snapshot
  try {
    return await send()
  } finally {
    if (inFlightRef.current === snapshot) {
      inFlightRef.current = null
    }
  }
}

function acknowledgeSave(
  refs: {
    revisionRef: MutableRefObject<number>
    lastSavedRef: MutableRefObject<CheckInDraftSnapshot | null>
    seenValuesRef: MutableRefObject<CheckInVehicleValues>
  },
  revision: number,
  snapshot: CheckInDraftSnapshot,
) {
  // A newer record (a correction on the order) may have arrived while this save was on its way.
  if (revision < refs.revisionRef.current) {
    return
  }
  refs.revisionRef.current = revision
  refs.lastSavedRef.current = snapshot
  refs.seenValuesRef.current = {
    odometer: snapshot.odometer ?? refs.seenValuesRef.current.odometer,
    fuel_level: snapshot.fuel_level ?? refs.seenValuesRef.current.fuel_level,
  }
}

/** What the server lacks of the shown draft: the revision to send it from, or null when it holds everything. */
function unsentInput(shown: CheckInDraftSnapshot | null, saved: CheckInDraftSnapshot | null, baseRevision: number) {
  return shown && saved && !snapshotsEqual(saved, shown) ? { baseRevision } : null
}

function isOfflineQuotaError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'CHECK_IN_OFFLINE_QUOTA' || isQuotaExceededError(error)
}

/** Sends a draft the server still lacks, when the network is back and every few seconds after. */
function useResendUnsentDraft({
  draft,
  unsentRef,
  triggerAutoSave,
  hasPendingSave,
}: {
  draft: CheckInDraftSnapshot | null
  unsentRef: MutableRefObject<{ baseRevision: number } | null>
  triggerAutoSave: (snapshot: CheckInDraftSnapshot, options?: { immediate: boolean }) => Promise<void>
  hasPendingSave: () => boolean
}) {
  const latestDraftRef = useRef(draft)
  useEffect(() => {
    latestDraftRef.current = draft
  }, [draft])

  const sendUnsent = useCallback(() => {
    if (unsentRef.current && latestDraftRef.current) {
      void triggerAutoSave(latestDraftRef.current, { immediate: true })
    }
  }, [triggerAutoSave, unsentRef])
  // A tick must not abort a save that is still running.
  useOnBackOnline(() => {
    if (!hasPendingSave()) sendUnsent()
  }, UNSENT_RETRY_MS)

  return sendUnsent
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
  const draftRef = useRef<CheckInDraftSnapshot | null>(null)
  const seenValuesRef = useRef<CheckInVehicleValues>({ odometer: null, fuel_level: null })
  const inFlightRef = useRef<CheckInDraftSnapshot | null>(null)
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

  /**
   * The server took `sent`. A draft with links it could not take yet, or one that a newer draft replaced while it
   * was on its way (`superseded`), leaves something unsent on top of it.
   */
  const rememberSaved = useCallback(
    async (snapshot: CheckInDraftSnapshot, sent: CheckInDraftSnapshot, revision: number, superseded: boolean) => {
      acknowledgeSave({ revisionRef, lastSavedRef, seenValuesRef }, revision, sent)
      if (superseded) {
        unsentRef.current = { baseRevision: revision }
        return
      }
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
          send: (input) => sendTracked(inFlightRef, sent, () => updateDraftRef.current.mutateAsync(input)),
        })
        if (result === 'unsent') {
          unsentRef.current ??= { baseRevision: revisionRef.current }
          await persistDraftLocallyRef.current?.(snapshot, true, true, unsentRef.current.baseRevision)
          return
        }
        if (result === 'superseded') {
          return
        }
        await rememberSaved(snapshot, sent, result.revision, signal.aborted)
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
      if (isOfflineQuotaError(error)) {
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

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  const onValuesConflict = useCallback(() => {
    clearPendingSave()
    abortInFlightSave()
    void onRevisionConflictRef.current?.()
  }, [abortInFlightSave, clearPendingSave])

  const onValuesMerged = useCallback(
    (merged: CheckInDraftSnapshot) => {
      // A pending save still carries the superseded values.
      clearPendingSave()
      if (shouldSaveSnapshot(merged)) {
        void persistDraftLocallyRef.current?.(merged, true, false, unsentRef.current?.baseRevision)
        void triggerAutoSave(merged)
      }
    },
    [clearPendingSave, shouldSaveSnapshot, triggerAutoSave],
  )

  useCheckInDraftHydration({
    record,
    readOnly,
    orderPrefill,
    lastSavedRef,
    revisionRef,
    hydrateFromServerRef,
    setDraft,
    triggerAutoSave,
    draftRef,
    seenValuesRef,
    inFlightRef,
    unansweredRef,
    onValuesConflict,
    onValuesMerged,
  })

  const sendUnsent = useResendUnsentDraft({ draft, unsentRef, triggerAutoSave, hasPendingSave })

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
      hydrateFromServerRef.current = false
      setDraft(snapshot)
    },
    [],
  )

  /**
   * A conflict nobody could solve yet (no answer from the server): a late record must not replace the draft, and an
   * unsaved one is sent again from its old revision, so the server reports the conflict again.
   */
  const keepDraftUnsent = useCallback(() => {
    hydrateFromServerRef.current = false
    unsentRef.current ??= unsentInput(draftRef.current, lastSavedRef.current, revisionRef.current)
  }, [])

  /** A draft stored on the device that the server lacks: keep it unsent and send it (AUT-3901). */
  const restoreLocalDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, baseRevision: number) => {
      unsentRef.current = { baseRevision }
      hydrateFromServerRef.current = false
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
    keepDraftUnsent,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    sendUnsent,
    readOnlyMessage: readOnly ? t('checkIn.completedBanner') : null,
  }
}
