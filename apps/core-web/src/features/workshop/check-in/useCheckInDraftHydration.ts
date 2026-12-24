import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import {
  applyOrderPrefill,
  draftFromCheckIn,
  snapshotsEqual,
  type CheckInDraftSnapshot,
  type CheckInOrderPrefill,
} from './check-in-draft'
import { rebaseDraft, takeRecord, type CheckInDraftSync } from './check-in-draft-sync'

type Options = {
  record: WorkshopCheckIn | null | undefined
  readOnly: boolean
  orderPrefill: CheckInOrderPrefill | undefined
  syncRef: MutableRefObject<CheckInDraftSync>
  setDraft: Dispatch<SetStateAction<CheckInDraftSnapshot | null>>
  triggerAutoSave: (snapshot: CheckInDraftSnapshot) => Promise<void>
  draftRef: MutableRefObject<CheckInDraftSnapshot | null>
  /** The draft is replaced: a save that still waits holds the old one and must not go out on the new revision. */
  dropWaitingSave: () => void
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
  syncRef,
  setDraft,
  triggerAutoSave,
  draftRef,
  dropWaitingSave,
  onValuesConflict,
  onValuesMerged,
}: Options) {
  const orderPrefillRef = useRef(orderPrefill)
  useEffect(() => {
    orderPrefillRef.current = orderPrefill
  }, [orderPrefill])

  const show = useCallback(
    (content: CheckInDraftSnapshot) => {
      draftRef.current = content
      setDraft(content)
    },
    [draftRef, setDraft],
  )

  /** A completed record is the protocol: it is shown as it is, never with values that only this device has. */
  const showCompleted = useCallback(
    (next: CheckInDraftSnapshot, revision: number, saved: CheckInDraftSnapshot) => {
      const draft = draftRef.current ?? saved
      const losesInput = !snapshotsEqual(draft, saved) && !snapshotsEqual(draft, next)
      takeRecord(syncRef.current, next, revision)
      show(next)
      if (losesInput) onValuesConflict()
    },
    [draftRef, onValuesConflict, show, syncRef],
  )

  /** A newer server record while the draft is open: adopt what only the server changed, or raise the conflict. */
  const followNewerRecord = useCallback(
    (next: CheckInDraftSnapshot, revision: number, saved: CheckInDraftSnapshot) => {
      const { merged, taken, conflict } = rebaseDraft(syncRef.current, draftRef.current ?? saved, next, revision)
      if (conflict) {
        syncRef.current.reportedRevision = revision
        onValuesConflict()
        return
      }
      if (!taken) return
      show(merged)
      onValuesMerged(merged)
    },
    [draftRef, onValuesConflict, onValuesMerged, show, syncRef],
  )

  useEffect(() => {
    if (!record) {
      return
    }
    const sync = syncRef.current
    const next = draftFromCheckIn(record)
    if (sync.saved && !sync.hydrateFromServer) {
      // An older cached record must not move the revision back.
      if (record.revision <= sync.revision || record.revision === sync.reportedRevision) return
      const follow = readOnly ? showCompleted : followNewerRecord
      follow(next, record.revision, sync.saved)
      return
    }
    dropWaitingSave()
    takeRecord(sync, next, record.revision)
    const prefilled = readOnly ? next : applyOrderPrefill(next, orderPrefillRef.current)
    show(prefilled)
    if (!snapshotsEqual(next, prefilled)) {
      void triggerAutoSave(prefilled)
    }
  }, [record, readOnly, triggerAutoSave, dropWaitingSave, syncRef, show, showCompleted, followNewerRecord])
}
