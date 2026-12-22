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
  ) => Promise<void>
  onServerDraftSaved?: (snapshot: CheckInDraftSnapshot) => Promise<void>
  orderPrefill?: CheckInOrderPrefill
  /** Shared with the photo queue so both send one at a time. */
  sendTurn?: CheckInSendTurn
}

type PersistDraft = Options['persistDraftLocally']

/** Stores the draft on the device before it is sent. */
async function persistBeforeSend(persist: PersistDraft, snapshot: CheckInDraftSnapshot) {
  try {
    await persist?.(snapshot, true, false)
  } catch (persistError: unknown) {
    if (isQuotaExceededError(persistError)) {
      throw Object.assign(new Error('quota_exceeded'), {
        code: 'CHECK_IN_OFFLINE_QUOTA',
      })
    }
    throw persistError
  }
}

async function persistAfterFailure(persist: PersistDraft, snapshot: CheckInDraftSnapshot) {
  try {
    await persist?.(snapshot, true, true)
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
}: Options) {
  const { t } = useTranslation('workshop')
  const updateDraft = useUpdateWorkshopCheckInDraft()
  const updateDraftRef = useRef(updateDraft)
  const onServerDraftSavedRef = useRef(onServerDraftSaved)
  const persistDraftLocallyRef = useRef(persistDraftLocally)
  const readOnlyRef = useRef(readOnly)
  const [draft, setDraft] = useState<CheckInDraftSnapshot | null>(null)
  const lastSavedRef = useRef<CheckInDraftSnapshot | null>(null)
  const revisionRef = useRef(1)
  const [turn] = useState(() => sendTurn ?? createCheckInSendTurn())
  const unconfirmedRef = useRef<CheckInDraftSnapshot | null>(null)
  // Set while the server lacks the draft. A refetch must not move its base, or a foreign change is overwritten.
  const unsentRef = useRef<{ baseRevision: number } | null>(null)
  const hydrateFromServerRef = useRef(false)
  const recordRef = useRef(record)
  const onRevisionConflictRef = useRef(onRevisionConflict)

  useEffect(() => {
    updateDraftRef.current = updateDraft
    onServerDraftSavedRef.current = onServerDraftSaved
    persistDraftLocallyRef.current = persistDraftLocally
    readOnlyRef.current = readOnly
    recordRef.current = record
    onRevisionConflictRef.current = onRevisionConflict
  }, [
    onRevisionConflict,
    onServerDraftSaved,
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

  const save = useCallback(
    async (snapshot: CheckInDraftSnapshot, signal: AbortSignal) => {
      if (readOnlyRef.current || !recordRef.current || !shouldSaveSnapshot(snapshot)) {
        return
      }
      await persistBeforeSend(persistDraftLocallyRef.current, snapshot)
      try {
        const result = await sendCheckInDraft({
          orderId,
          snapshot,
          signal,
          turn,
          knownRevision: () => unsentRef.current?.baseRevision ?? revisionRef.current,
          unconfirmedRef,
          send: (input) => updateDraftRef.current.mutateAsync(input),
        })
        if (result === 'unsent') {
          unsentRef.current ??= { baseRevision: revisionRef.current }
          await persistDraftLocallyRef.current?.(snapshot, true, true)
          return
        }
        if (result === 'superseded' || signal.aborted) {
          return
        }
        unsentRef.current = null
        revisionRef.current = result.revision
        lastSavedRef.current = snapshot
        await onServerDraftSavedRef.current?.(snapshot)
      } catch (error: unknown) {
        await persistAfterFailure(persistDraftLocallyRef.current, snapshot)
        throw error
      }
    },
    [orderId, shouldSaveSnapshot, turn],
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
        void onRevisionConflictRef.current?.()
      }
      if (code === 'CHECK_IN_COMPLETED') {
        void onRevisionConflictRef.current?.()
      }
    },
    [t],
  )

  const { saveStatus, triggerAutoSave, clearPendingSave, abortInFlightSave } =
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

  const resendUnsent = useCallback(() => {
    if (unsentRef.current && latestDraftRef.current) {
      void triggerAutoSave(latestDraftRef.current, { immediate: true })
    }
  }, [triggerAutoSave])
  useOnBackOnline(resendUnsent, UNSENT_RETRY_MS)

  const patchDraft = useCallback(
    (patch: Partial<CheckInDraftSnapshot>) => {
      setDraft((current) => {
        if (!current) {
          return current
        }
        const next = { ...current, ...patch }
        void persistDraftLocallyRef.current?.(next, true, false)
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
        void persistDraftLocallyRef.current?.(next, true, false)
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
    return unsentRef.current ? undefined : revisionRef.current
  }, [draft, readOnly, triggerAutoSave])

  const replaceDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, revision?: number) => {
      if (typeof revision === 'number') {
        revisionRef.current = revision
      }
      lastSavedRef.current = snapshot
      unsentRef.current = null
      setDraft(snapshot)
    },
    [],
  )

  return {
    draft,
    setDraft,
    replaceDraft,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    readOnlyMessage: readOnly ? t('checkIn.completedBanner') : null,
  }
}
