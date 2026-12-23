import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import {
  applyOrderPrefill,
  draftFromCheckIn,
  reconcileVehicleValues,
  snapshotsEqual,
  vehicleValuesOf,
  type CheckInDraftSnapshot,
  type CheckInOrderPrefill,
  type CheckInVehicleValues,
} from './check-in-draft'

type Options = {
  record: WorkshopCheckIn | null | undefined
  readOnly: boolean
  orderPrefill: CheckInOrderPrefill | undefined
  lastSavedRef: MutableRefObject<CheckInDraftSnapshot | null>
  revisionRef: MutableRefObject<number>
  hydrateFromServerRef: MutableRefObject<boolean>
  setDraft: Dispatch<SetStateAction<CheckInDraftSnapshot | null>>
  triggerAutoSave: (snapshot: CheckInDraftSnapshot) => Promise<void>
  draftRef: MutableRefObject<CheckInDraftSnapshot | null>
  seenValuesRef: MutableRefObject<CheckInVehicleValues>
  inFlightRef: MutableRefObject<CheckInDraftSnapshot | null>
  unansweredRef: MutableRefObject<Array<{ snapshot: CheckInDraftSnapshot }>>
  /** The server changed a value the user changed too; the draft keeps its old revision. */
  onValuesConflict: () => void
  /** The server changed values and the draft has unsaved edits that must be saved on top of them. */
  onValuesMerged: (merged: CheckInDraftSnapshot) => void
}

/** Hydrates the draft from the server record; km/fuel missing there come from the intake order (AUT-1952). */
export function useCheckInDraftHydration({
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
}: Options) {
  const orderPrefillRef = useRef(orderPrefill)
  useEffect(() => {
    orderPrefillRef.current = orderPrefill
  }, [orderPrefill])

  /** A newer server record while the draft is open: adopt corrected km/fuel, or raise the conflict. */
  const followNewerRecord = useCallback(
    (next: CheckInDraftSnapshot, revision: number, lastSaved: CheckInDraftSnapshot) => {
      const draft = draftRef.current ?? lastSaved
      const seen = seenValuesRef.current
      seenValuesRef.current = vehicleValuesOf(next)
      const { taken, conflict } = reconcileVehicleValues({
        server: next,
        seen,
        draft,
        inFlight: inFlightRef.current,
        unanswered: unansweredRef.current.map((own) => own.snapshot),
      })
      if (conflict && !readOnly) {
        onValuesConflict()
        return
      }
      revisionRef.current = revision
      if (readOnly || Object.keys(taken).length === 0) {
        return
      }
      const merged = { ...draft, ...taken }
      draftRef.current = merged
      lastSavedRef.current = { ...lastSaved, ...taken }
      setDraft(merged)
      onValuesMerged(merged)
    },
    [readOnly, draftRef, seenValuesRef, inFlightRef, unansweredRef, revisionRef, lastSavedRef, setDraft, onValuesConflict, onValuesMerged],
  )

  useEffect(() => {
    if (!record) {
      return
    }
    const next = draftFromCheckIn(record)
    const lastSaved = lastSavedRef.current
    if (lastSaved && !hydrateFromServerRef.current) {
      // An older cached record must not move the revision back.
      if (record.revision > revisionRef.current) {
        followNewerRecord(next, record.revision, lastSaved)
      }
      return
    }
    hydrateFromServerRef.current = false
    revisionRef.current = record.revision
    seenValuesRef.current = vehicleValuesOf(next)
    lastSavedRef.current = next
    const prefilled = readOnly ? next : applyOrderPrefill(next, orderPrefillRef.current)
    draftRef.current = prefilled
    setDraft(prefilled)
    if (!snapshotsEqual(next, prefilled)) {
      void triggerAutoSave(prefilled)
    }
  }, [
    record,
    readOnly,
    triggerAutoSave,
    lastSavedRef,
    revisionRef,
    hydrateFromServerRef,
    setDraft,
    draftRef,
    seenValuesRef,
    followNewerRecord,
  ])
}
