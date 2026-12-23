import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useUpdateWorkshopCheckInDraft,
  type WorkshopCheckIn,
} from '@/api/workshop-check-in'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import {
  describeWorkshopCheckInError,
  resolveWorkshopCheckInErrorCode,
} from './check-in-errors'
import {
  buildUpdatePayload,
  type CheckInOrderPrefill,
  snapshotsEqual,
  type CheckInDraftSnapshot,
} from './check-in-draft'
import { useCheckInDraftHydration } from './useCheckInDraftHydration'
import { isQuotaExceededError } from './check-in-offline-quota'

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
  /** Drops what the server would reject from the payload; the local draft keeps it for a later retry. */
  toServerSnapshot?: (snapshot: CheckInDraftSnapshot) => CheckInDraftSnapshot
}

const unchanged = (snapshot: CheckInDraftSnapshot) => snapshot

export function useCheckInDraftAutosave({
  orderId,
  record,
  readOnly,
  onRevisionConflict,
  persistDraftLocally,
  onServerDraftSaved,
  orderPrefill,
  toServerSnapshot = unchanged,
}: Options) {
  const { t } = useTranslation('workshop')
  const updateDraft = useUpdateWorkshopCheckInDraft()
  const updateDraftRef = useRef(updateDraft)
  const onServerDraftSavedRef = useRef(onServerDraftSaved)
  const persistDraftLocallyRef = useRef(persistDraftLocally)
  const readOnlyRef = useRef(readOnly)
  const toServerSnapshotRef = useRef(toServerSnapshot)
  const [draft, setDraft] = useState<CheckInDraftSnapshot | null>(null)
  const lastSavedRef = useRef<CheckInDraftSnapshot | null>(null)
  const revisionRef = useRef(1)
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
    toServerSnapshotRef.current = toServerSnapshot
  }, [
    onRevisionConflict,
    onServerDraftSaved,
    persistDraftLocally,
    readOnly,
    record,
    toServerSnapshot,
    updateDraft,
  ])

  const save = useCallback(
    async (snapshot: CheckInDraftSnapshot, signal: AbortSignal) => {
      const currentRecord = recordRef.current
      if (readOnlyRef.current || !currentRecord) {
        return
      }
      if (
        lastSavedRef.current &&
        snapshotsEqual(lastSavedRef.current, snapshot)
      ) {
        return
      }
      if (persistDraftLocallyRef.current) {
        try {
          await persistDraftLocallyRef.current(snapshot, true, false)
        } catch (persistError: unknown) {
          if (isQuotaExceededError(persistError)) {
            throw Object.assign(new Error('quota_exceeded'), {
              code: 'CHECK_IN_OFFLINE_QUOTA',
            })
          }
          throw persistError
        }
      }
      try {
        const sent = toServerSnapshotRef.current(snapshot)
        const result = await updateDraftRef.current.mutateAsync({
          orderId,
          body: buildUpdatePayload(revisionRef.current, sent),
        })
        if (signal.aborted) {
          return
        }
        revisionRef.current = result.revision
        // What the server holds: a dropped photo link is sent again once its upload succeeded.
        lastSavedRef.current = sent
        await onServerDraftSavedRef.current?.(snapshot)
      } catch (error: unknown) {
        if (persistDraftLocallyRef.current) {
          try {
            await persistDraftLocallyRef.current(snapshot, true, true)
          } catch {
            // Keep the original server/network error for conflict handling.
          }
        }
        throw error
      }
    },
    [orderId],
  )

  const debouncedSaveHelpersRef = useRef({
    clearPendingSave: () => {},
    abortInFlightSave: () => {},
  })

  const shouldSaveSnapshot = useCallback((snapshot: CheckInDraftSnapshot) => {
    return (
      !lastSavedRef.current || !snapshotsEqual(lastSavedRef.current, snapshot)
    )
  }, [])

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
    // `undefined` = the server does not hold this draft, so it must not be completed.
    const saved = lastSavedRef.current
    const stored = saved !== null && snapshotsEqual(saved, toServerSnapshotRef.current(draft))
    return stored ? revisionRef.current : undefined
  }, [draft, readOnly, triggerAutoSave])

  const replaceDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, revision?: number) => {
      if (typeof revision === 'number') {
        revisionRef.current = revision
      }
      lastSavedRef.current = snapshot
      setDraft(snapshot)
    },
    [],
  )

  /** A local draft the server has not confirmed: shown at once, and sent until the server holds it. */
  const restoreDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, revision: number) => {
      revisionRef.current = revision
      setDraft(snapshot)
      void triggerAutoSave(snapshot)
    },
    [triggerAutoSave],
  )

  return {
    draft,
    setDraft,
    replaceDraft,
    restoreDraft,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    readOnlyMessage: readOnly ? t('checkIn.completedBanner') : null,
  }
}
