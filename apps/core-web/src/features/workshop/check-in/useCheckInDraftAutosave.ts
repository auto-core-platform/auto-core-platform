import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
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
  type CheckInVehicleValues,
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
  if (revision <= refs.revisionRef.current) {
    return
  }
  refs.revisionRef.current = revision
  refs.lastSavedRef.current = snapshot
  refs.seenValuesRef.current = {
    odometer: snapshot.odometer ?? refs.seenValuesRef.current.odometer,
    fuel_level: snapshot.fuel_level ?? refs.seenValuesRef.current.fuel_level,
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
  const hydrateFromServerRef = useRef(false)
  const draftRef = useRef<CheckInDraftSnapshot | null>(null)
  const seenValuesRef = useRef<CheckInVehicleValues>({ odometer: null, fuel_level: null })
  const inFlightRef = useRef<CheckInDraftSnapshot | null>(null)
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
        const result = await sendTracked(inFlightRef, snapshot, () =>
          updateDraftRef.current.mutateAsync({
            orderId,
            body: buildUpdatePayload(revisionRef.current, snapshot),
          }),
        )
        if (signal.aborted) {
          return
        }
        acknowledgeSave({ revisionRef, lastSavedRef, seenValuesRef }, result.revision, snapshot)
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
        void persistDraftLocallyRef.current?.(merged, true, false)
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
    onValuesConflict,
    onValuesMerged,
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
    return revisionRef.current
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
