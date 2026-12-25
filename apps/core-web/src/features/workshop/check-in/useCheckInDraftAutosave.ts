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
  type CheckInDraftPatch,
  type CheckInOrderPrefill,
  snapshotsEqual,
  withoutMedia,
  type CheckInDraftSnapshot,
} from './check-in-draft'
import {
  acknowledgeSave,
  createDraftSync,
  draftBasis,
  holdsDraft,
  rebaseAfterRefusal,
  type CheckInDraftSync,
  type DraftBasis,
} from './check-in-draft-sync'
import { useCheckInLocalDraft } from './useCheckInLocalDraft'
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
  /** `basis` is what the conflicting draft was typed on. */
  onRevisionConflict?: (basis: DraftBasis) => Promise<WorkshopCheckIn | null | undefined>
  persistDraftLocally?: (
    snapshot: CheckInDraftSnapshot,
    dirty: boolean,
    announce?: boolean,
    /** The revision the draft is based on. */
    baseRevision?: number,
    basis?: DraftBasis,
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
type DraftBase = { revision: number; basis: DraftBasis }

/** Stores the draft on the device before it is sent. */
async function persistBeforeSend(persist: PersistDraft, snapshot: CheckInDraftSnapshot, base: DraftBase) {
  try {
    await persist?.(snapshot, true, false, base.revision, base.basis)
  } catch (persistError: unknown) {
    if (isQuotaExceededError(persistError)) {
      throw Object.assign(new Error('quota_exceeded'), {
        code: 'CHECK_IN_OFFLINE_QUOTA',
      })
    }
    throw persistError
  }
}

async function persistAfterFailure(persist: PersistDraft, snapshot: CheckInDraftSnapshot, base: DraftBase) {
  try {
    await persist?.(snapshot, true, true, base.revision, base.basis)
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

/** Counts the save as running until it ends, whatever its outcome. */
async function whileRunning(sync: CheckInDraftSync, run: () => Promise<void>): Promise<void> {
  sync.running += 1
  try {
    await run()
  } finally {
    sync.running -= 1
  }
}

/** The server holds exactly this draft, and no running save is about to change that. */
function isStored(sync: CheckInDraftSync, snapshot: CheckInDraftSnapshot): boolean {
  return sync.unsent === null && sync.running === 0 && holdsDraft(sync, snapshot)
}

/** The server holds this draft, apart from links to photos whose upload gave up. They stay unsent for a retry. */
function isStoredWithout(sync: CheckInDraftSync, snapshot: CheckInDraftSnapshot, mediaIds: string[]): boolean {
  const stripped = withoutMedia(snapshot, mediaIds)
  return stripped !== snapshot && sync.running === 0 && holdsDraft(sync, stripped)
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

  /** Stored with the record the draft is based on, not the newest one seen: that may be a colleague's. */
  const currentBase = useCallback(
    (): DraftBase => ({
      revision: syncRef.current.unsent?.baseRevision ?? turn.revision(syncRef.current.revision),
      basis: draftBasis(syncRef.current),
    }),
    [turn],
  )

  /** The device copy of an edit. A value put back to what the server holds leaves nothing to send. */
  const persistEdit = useCallback(
    (next: CheckInDraftSnapshot) => {
      const { revision, basis } = currentBase()
      void persistDraftLocallyRef.current?.(next, !isStored(syncRef.current, next), false, revision, basis)
    },
    [currentBase],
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
        await persistDraftLocallyRef.current?.(snapshot, true, true, sync.revision, draftBasis(sync))
        return
      }
      sync.unsent = null
      await onServerDraftSavedRef.current?.(snapshot, sync.revision)
    },
    [],
  )

  const debouncedSaveHelpersRef = useRef({
    clearPendingSave: () => {},
    abortInFlightSave: () => {},
  })

  const showRebased = useCallback((merged: CheckInDraftSnapshot) => {
    // A waiting save still lacks the values of the colleague.
    debouncedSaveHelpersRef.current.clearPendingSave()
    draftRef.current = merged
    setDraft(merged)
  }, [])

  const sendDraft = useCallback(
    async function sendDraft(snapshot: CheckInDraftSnapshot, signal: AbortSignal): Promise<void> {
      const sync = syncRef.current
      const { merges } = sync
      const outdated = () => sync.merges !== merges
      const base = currentBase()
      await persistBeforeSend(persistDraftLocallyRef.current, snapshot, base)
      let sent = snapshot
      const rebased = { draft: null as CheckInDraftSnapshot | null }
      try {
        const result = await sendCheckInDraft({
          orderId,
          snapshot,
          signal,
          turn,
          knownRevision: () => sync.unsent?.baseRevision ?? sync.revision,
          baseline: () => sync.saved,
          outdated,
          rebase: (fresh) => {
            rebased.draft = rebaseAfterRefusal(sync, draftRef.current ?? snapshot, fresh)
            if (rebased.draft) showRebased(rebased.draft)
            return rebased.draft !== null
          },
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
        if (result === 'rebased') {
          // Sent below: a failure then belongs to the new draft.
        } else if (result === 'unsent') {
          sync.unsent ??= { baseRevision: sync.revision }
          await persistDraftLocallyRef.current?.(snapshot, true, true, sync.unsent.baseRevision, draftBasis(sync))
        } else {
          await rememberSaved(snapshot, sent, result, signal.aborted)
        }
      } catch (error: unknown) {
        if (isRefusedForGood(error)) {
          sync.refused = snapshot
          sync.unsent ??= { baseRevision: sync.revision }
        }
        // Not over a draft that holds newer server values.
        if (!outdated()) await persistAfterFailure(persistDraftLocallyRef.current, snapshot, base)
        throw error
      }
      if (!rebased.draft) return
      if (sync.unsent || !holdsDraft(sync, rebased.draft)) await sendDraft(rebased.draft, signal)
      else await onServerDraftSavedRef.current?.(rebased.draft, sync.revision)
    },
    [currentBase, orderId, rememberSaved, showRebased, turn],
  )

  const save = useCallback(
    async (snapshot: CheckInDraftSnapshot, signal: AbortSignal) => {
      if (readOnlyRef.current || !recordRef.current || !shouldSaveSnapshot(snapshot)) return
      await whileRunning(syncRef.current, () => sendDraft(snapshot, signal))
    },
    [sendDraft, shouldSaveSnapshot],
  )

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
        const basis = draftBasis(sync)
        sync.hydrateFromServer = true
        sync.unsent = null
        sync.unanswered.current = []
        void onRevisionConflictRef.current?.(basis)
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
    void onRevisionConflictRef.current?.(draftBasis(syncRef.current))
  }, [dropWaitingSave])

  const onValuesMerged = useCallback(
    (merged: CheckInDraftSnapshot) => {
      // A pending save still carries the superseded values.
      clearPendingSave()
      if (shouldSaveSnapshot(merged)) {
        persistEdit(merged)
        void triggerAutoSave(merged)
      }
    },
    [clearPendingSave, persistEdit, shouldSaveSnapshot, triggerAutoSave],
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
        persistEdit(next)
        triggerAutoSave(next)
        return next
      })
    },
    [persistEdit, triggerAutoSave],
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
        persistEdit(next)
        triggerAutoSave(next)
        return next
      })
    },
    [persistEdit, triggerAutoSave],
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
        persistEdit(next)
        // A save that still waits names the deleted photo.
        if (isStored(sync, next)) dropWaitingSave()
        else void triggerAutoSave(next)
        return next
      })
    },
    [dropWaitingSave, persistEdit, triggerAutoSave],
  )

  /** The revision that holds the draft; `merged` when the save also brought in changes of a colleague. */
  const flushBeforeNavigate = useCallback(async (): Promise<number | 'merged' | undefined> => {
    const sync = syncRef.current
    if (!draft || readOnly) {
      return sync.revision
    }
    const { merges } = sync
    if (!isRefused(sync, draft)) await triggerAutoSave(draft, { immediate: true })
    const isReady = (current: CheckInDraftSnapshot) =>
      isStored(sync, current) || isStoredWithout(sync, current, givenUpMediaIds?.() ?? [])
    if (isReady(draft)) return turn.revision(sync.revision)
    // Undefined: the server does not hold this draft yet.
    return sync.merges !== merges && draftRef.current && isReady(draftRef.current) ? 'merged' : undefined
  }, [draft, givenUpMediaIds, readOnly, triggerAutoSave, turn])

  const { replaceDraft, restoreLocalDraft, reapplyLocalDraft, settleWithoutServer } = useCheckInLocalDraft({
    syncRef,
    draftRef,
    recordRef,
    setDraft,
    dropWaitingSave,
    triggerAutoSave,
    onServerDraftSavedRef,
    isStored,
  })

  return {
    draft,
    setDraft,
    replaceDraft,
    restoreLocalDraft,
    forgetMedia,
    reapplyLocalDraft,
    settleWithoutServer,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    sendUnsent,
    readOnlyMessage: readOnly ? t('checkIn.completedBanner') : null,
  }
}
