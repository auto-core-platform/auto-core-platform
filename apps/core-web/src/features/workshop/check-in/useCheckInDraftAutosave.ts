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
  isRefusedForGood,
  resolveWorkshopCheckInErrorCode,
} from './check-in-errors'
import {
  draftFromCheckIn,
  type CheckInDraftPatch,
  type CheckInOrderPrefill,
  snapshotsEqual,
  withoutMedia,
  type CheckInDraftSnapshot,
} from './check-in-draft'
import { acknowledgeSave, createDraftSync, takeRecord, type CheckInDraftSync } from './check-in-draft-sync'
import { useCheckInDraftHydration } from './useCheckInDraftHydration'
import { isQuotaExceededError } from './check-in-offline-quota'
import {
  createCheckInSendTurn,
  sendCheckInDraft,
  type CheckInSendTurn,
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
    /** The revision the draft is based on. */
    baseRevision?: number,
  ) => Promise<void>
  onServerDraftSaved?: (snapshot: CheckInDraftSnapshot, revision: number) => Promise<void>
  orderPrefill?: CheckInOrderPrefill
  /** Shared with the photo queue so both send one at a time. */
  sendTurn?: CheckInSendTurn
  /** Photos still queued for upload; damage markers are sent without them until they are on the server. */
  pendingMediaIds?: () => Promise<string[]>
  /** Queued photos that will not upload on their own: a draft missing only their links may be completed. */
  givenUpMediaIds?: () => string[]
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
  sync: CheckInDraftSync,
  sent: { snapshot: CheckInDraftSnapshot; revision: number },
  send: () => Promise<T>,
): Promise<T> {
  sync.inFlight = sent
  try {
    return await send()
  } finally {
    if (sync.inFlight === sent) {
      sync.inFlight = null
    }
  }
}

/** The server holds exactly this draft. */
function isStored(sync: CheckInDraftSync, snapshot: CheckInDraftSnapshot): boolean {
  return sync.unsent === null && sync.saved !== null && snapshotsEqual(sync.saved, snapshot)
}

/** The server holds this draft, apart from links to photos whose upload gave up. They stay unsent for a retry. */
function isStoredWithout(sync: CheckInDraftSync, snapshot: CheckInDraftSnapshot, mediaIds: string[]): boolean {
  const stripped = withoutMedia(snapshot, mediaIds)
  return stripped !== snapshot && sync.saved !== null && snapshotsEqual(sync.saved, stripped)
}

function isRefused(sync: CheckInDraftSync, snapshot: CheckInDraftSnapshot): boolean {
  return sync.refused !== null && snapshotsEqual(sync.refused, snapshot)
}

/** One error per refused draft, however often a photo upload tries it again. */
function isRepeatedRefusal(sync: CheckInDraftSync, error: unknown): boolean {
  if (!isRefusedForGood(error) || !sync.refused) return false
  const repeated = sync.refusalShown !== null && snapshotsEqual(sync.refusalShown, sync.refused)
  sync.refusalShown = sync.refused
  return repeated
}

function isOfflineQuotaError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'CHECK_IN_OFFLINE_QUOTA' || isQuotaExceededError(error)
}

/** Sends a draft the server still lacks, when the network is back and every few seconds after. */
function useResendUnsentDraft({
  draft,
  syncRef,
  triggerAutoSave,
  hasPendingSave,
}: {
  draft: CheckInDraftSnapshot | null
  syncRef: MutableRefObject<CheckInDraftSync>
  triggerAutoSave: (snapshot: CheckInDraftSnapshot, options?: { immediate: boolean }) => Promise<void>
  hasPendingSave: () => boolean
}) {
  const latestDraftRef = useRef(draft)
  useEffect(() => {
    latestDraftRef.current = draft
  }, [draft])

  const sendUnsent = useCallback(() => {
    const latest = latestDraftRef.current
    // A refused draft stays failed: triggering it again would only drop the warning before the tab closes.
    if (!syncRef.current.unsent || !latest || isRefused(syncRef.current, latest)) return
    void triggerAutoSave(latest, { immediate: true })
  }, [triggerAutoSave, syncRef])
  // A tick must not abort a save that is still running.
  useOnBackOnline(() => {
    if (!hasPendingSave()) sendUnsent()
  }, UNSENT_RETRY_MS)

  /** After a photo upload: the server may have refused the draft only because it lacked that photo. */
  return useCallback(() => {
    syncRef.current.refused = null
    sendUnsent()
  }, [sendUnsent, syncRef])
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
  givenUpMediaIds,
}: Options) {
  const { t } = useTranslation('workshop')
  const updateDraft = useUpdateWorkshopCheckInDraft()
  const updateDraftRef = useRef(updateDraft)
  const pendingMediaIdsRef = useRef(pendingMediaIds)
  const onServerDraftSavedRef = useRef(onServerDraftSaved)
  const persistDraftLocallyRef = useRef(persistDraftLocally)
  const readOnlyRef = useRef(readOnly)
  const [draft, setDraft] = useState<CheckInDraftSnapshot | null>(null)
  const syncRef = useRef<CheckInDraftSync>(createDraftSync())
  const [turn] = useState(() => sendTurn ?? createCheckInSendTurn())
  const draftRef = useRef<CheckInDraftSnapshot | null>(null)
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
    return !isStored(syncRef.current, snapshot) && !isRefused(syncRef.current, snapshot)
  }, [])

  /** Stored with the revision the draft is based on, not the newest one seen: that may be a colleague's. */
  const baseRevision = useCallback(
    () => syncRef.current.unsent?.baseRevision ?? turn.revision(syncRef.current.revision),
    [turn],
  )

  /**
   * The server took `sent`. A draft with links it could not take yet, or one that a newer draft replaced while it
   * was on its way (`superseded`), leaves something unsent on top of it.
   */
  const rememberSaved = useCallback(
    async (snapshot: CheckInDraftSnapshot, sent: CheckInDraftSnapshot, result: WorkshopCheckIn, superseded: boolean) => {
      const sync = syncRef.current
      acknowledgeSave(sync, sent, result)
      sync.refused = null
      sync.refusalShown = null
      if (superseded) {
        sync.unsent = { baseRevision: sync.revision }
        return
      }
      if (sent !== snapshot) {
        sync.unsent = { baseRevision: sync.revision }
        await persistDraftLocallyRef.current?.(snapshot, true, true, sync.revision)
        return
      }
      sync.unsent = null
      await onServerDraftSavedRef.current?.(snapshot, sync.revision)
    },
    [],
  )

  const save = useCallback(
    async (snapshot: CheckInDraftSnapshot, signal: AbortSignal) => {
      if (readOnlyRef.current || !recordRef.current || !shouldSaveSnapshot(snapshot)) {
        return
      }
      const sync = syncRef.current
      const { merges } = sync
      const outdated = () => sync.merges !== merges
      const base = baseRevision()
      await persistBeforeSend(persistDraftLocallyRef.current, snapshot, base)
      let sent = snapshot
      try {
        const result = await sendCheckInDraft({
          orderId,
          snapshot,
          signal,
          turn,
          knownRevision: () => sync.unsent?.baseRevision ?? sync.revision,
          baseline: () => sync.saved,
          outdated,
          unansweredRef: sync.unanswered,
          pendingMediaIds: pendingMediaIdsRef.current,
          onOutgoing: (outgoing) => {
            sent = outgoing
          },
          send: (input) =>
            sendTracked(sync, { snapshot: sent, revision: input.body.expected_revision }, () =>
              updateDraftRef.current.mutateAsync(input),
            ),
        })
        if (result === 'superseded') {
          return
        }
        if (result === 'unsent') {
          sync.unsent ??= { baseRevision: sync.revision }
          await persistDraftLocallyRef.current?.(snapshot, true, true, sync.unsent.baseRevision)
          return
        }
        await rememberSaved(snapshot, sent, result, signal.aborted)
      } catch (error: unknown) {
        if (isRefusedForGood(error)) {
          sync.refused = snapshot
          sync.unsent ??= { baseRevision: sync.revision }
        }
        // Not over a draft that holds newer server values.
        if (!outdated()) await persistAfterFailure(persistDraftLocallyRef.current, snapshot, base)
        throw error
      }
    },
    [baseRevision, orderId, rememberSaved, shouldSaveSnapshot, turn],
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
      if (isRepeatedRefusal(syncRef.current, error)) return
      const message = describeWorkshopCheckInError(error)
      toast.error(message)
      const code = resolveWorkshopCheckInErrorCode(error)
      if (code === 'CHECK_IN_CONFLICT' || code === 'CHECK_IN_COMPLETED') {
        debouncedSaveHelpersRef.current.clearPendingSave()
        debouncedSaveHelpersRef.current.abortInFlightSave()
        const sync = syncRef.current
        sync.hydrateFromServer = true
        sync.unsent = null
        sync.unanswered.current = []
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

  /** For a draft that gets replaced: the waiting save holds the old one and would go out on the new revision. */
  const dropWaitingSave = useCallback(() => {
    clearPendingSave()
    abortInFlightSave()
  }, [abortInFlightSave, clearPendingSave])

  const onValuesConflict = useCallback(() => {
    dropWaitingSave()
    void onRevisionConflictRef.current?.()
  }, [dropWaitingSave])

  const onValuesMerged = useCallback(
    (merged: CheckInDraftSnapshot) => {
      // A pending save still carries the superseded values.
      clearPendingSave()
      if (shouldSaveSnapshot(merged)) {
        void persistDraftLocallyRef.current?.(merged, true, false, baseRevision())
        void triggerAutoSave(merged)
      }
    },
    [baseRevision, clearPendingSave, shouldSaveSnapshot, triggerAutoSave],
  )

  useCheckInDraftHydration({
    record,
    readOnly,
    orderPrefill,
    syncRef,
    setDraft,
    triggerAutoSave,
    draftRef,
    dropWaitingSave,
    onValuesConflict,
    onValuesMerged,
  })

  const sendUnsent = useResendUnsentDraft({ draft, syncRef, triggerAutoSave, hasPendingSave })

  const patchDraft = useCallback(
    (patch: CheckInDraftPatch) => {
      setDraft((current) => {
        if (!current) {
          return current
        }
        const changes = typeof patch === 'function' ? patch(current) : patch
        if (!changes) {
          return current
        }
        const next = { ...current, ...changes }
        void persistDraftLocallyRef.current?.(next, true, false, baseRevision())
        triggerAutoSave(next)
        return next
      })
    },
    [baseRevision, triggerAutoSave],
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
        void persistDraftLocallyRef.current?.(next, true, false, baseRevision())
        triggerAutoSave(next)
        return next
      })
    },
    [baseRevision, triggerAutoSave],
  )

  /**
   * Our own photo delete also detaches the photo from the damage markers on the server. Without this the next
   * record looks like a change by someone else, and damages edited meanwhile raise a conflict. The draft on the
   * device stays marked as unsent only while it holds something else the server lacks.
   */
  const forgetMedia = useCallback(
    (mediaId: string) => {
      const sync = syncRef.current
      sync.saved = sync.saved && withoutMedia(sync.saved, [mediaId])
      sync.stored = sync.stored && withoutMedia(sync.stored, [mediaId])
      setDraft((current) => {
        const next = current && withoutMedia(current, [mediaId])
        if (next === current || !next) {
          return current
        }
        const onServer = sync.inFlight === null && isStored(sync, next)
        void persistDraftLocallyRef.current?.(next, !onServer, false, baseRevision())
        // A save that still waits names the deleted photo.
        if (onServer) dropWaitingSave()
        else void triggerAutoSave(next)
        return next
      })
    },
    [baseRevision, dropWaitingSave, triggerAutoSave],
  )

  const flushBeforeNavigate = useCallback(async () => {
    const sync = syncRef.current
    if (!draft || readOnly) {
      return sync.revision
    }
    if (!isRefused(sync, draft)) await triggerAutoSave(draft, { immediate: true })
    // Undefined: the server does not hold this draft yet.
    const stored = isStored(sync, draft) || isStoredWithout(sync, draft, givenUpMediaIds?.() ?? [])
    return stored ? turn.revision(sync.revision) : undefined
  }, [draft, givenUpMediaIds, readOnly, triggerAutoSave, turn])

  const replaceDraft = useCallback((snapshot: CheckInDraftSnapshot, revision: number) => {
    dropWaitingSave()
    const sync = syncRef.current
    takeRecord(sync, snapshot, revision)
    sync.unsent = null
    sync.refused = null
    sync.refusalShown = null
    sync.unanswered.current = []
    draftRef.current = snapshot
    setDraft(snapshot)
  }, [dropWaitingSave])

  /**
   * The server version could not be loaded to solve a conflict. A newer record this page already has is shown.
   * Otherwise the draft stays, still based on its old record, so the server reports the conflict again.
   * Returns the revision the shown draft is based on.
   */
  const settleWithoutServer = () => {
    const sync = syncRef.current
    const known = recordRef.current
    if (known && known.revision > sync.revision) {
      replaceDraft(draftFromCheckIn(known), known.revision)
      return known.revision
    }
    // A late record must not replace what is typed from now on.
    sync.hydrateFromServer = false
    if (draftRef.current && !isStored(sync, draftRef.current)) sync.unsent ??= { baseRevision: sync.revision }
    return sync.revision
  }

  /**
   * A draft stored on the device that the server lacks: keep it unsent and send it (AUT-3901). False when the page
   * already shows a newer record than the draft was typed on: sending it would overwrite that one.
   */
  const restoreLocalDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, typedOn: number) => {
      const sync = syncRef.current
      if (typedOn < sync.revision) return false
      sync.unsent = { baseRevision: typedOn }
      sync.hydrateFromServer = false
      draftRef.current = snapshot
      setDraft(snapshot)
      void triggerAutoSave(snapshot, { immediate: true })
      return true
    },
    [triggerAutoSave],
  )

  return {
    draft,
    setDraft,
    replaceDraft,
    restoreLocalDraft,
    forgetMedia,
    settleWithoutServer,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    sendUnsent,
    readOnlyMessage: readOnly ? t('checkIn.completedBanner') : null,
  }
}
