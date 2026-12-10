import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import {
  applyOrderPrefill,
  draftFromCheckIn,
  snapshotsEqual,
  type CheckInDraftSnapshot,
  type CheckInOrderPrefill,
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
}: Options) {
  const orderPrefillRef = useRef(orderPrefill)
  useEffect(() => {
    orderPrefillRef.current = orderPrefill
  }, [orderPrefill])

  useEffect(() => {
    if (!record) {
      return
    }
    const next = draftFromCheckIn(record)
    const prefilled = readOnly ? next : applyOrderPrefill(next, orderPrefillRef.current)
    revisionRef.current = record.revision
    if (lastSavedRef.current && !hydrateFromServerRef.current) {
      return
    }
    hydrateFromServerRef.current = false
    lastSavedRef.current = next
    setDraft(prefilled)
    if (!snapshotsEqual(next, prefilled)) {
      void triggerAutoSave(prefilled)
    }
  }, [record, readOnly, triggerAutoSave, lastSavedRef, revisionRef, hydrateFromServerRef, setDraft])
}
