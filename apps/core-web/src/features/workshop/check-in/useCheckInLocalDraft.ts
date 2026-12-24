import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import { draftFromCheckIn, type CheckInDraftSnapshot } from './check-in-draft'
import {
  adoptBasis,
  holdsDraft,
  mergeLocalDraft,
  takeRecord,
  type CheckInDraftSync,
  type LocalCheckInDraft,
} from './check-in-draft-sync'

type Options = {
  syncRef: MutableRefObject<CheckInDraftSync>
  draftRef: MutableRefObject<CheckInDraftSnapshot | null>
  recordRef: MutableRefObject<WorkshopCheckIn | null | undefined>
  setDraft: Dispatch<SetStateAction<CheckInDraftSnapshot | null>>
  dropWaitingSave: () => void
  triggerAutoSave: (snapshot: CheckInDraftSnapshot, options?: { immediate: boolean }) => Promise<void>
  onServerDraftSavedRef: MutableRefObject<
    ((snapshot: CheckInDraftSnapshot, revision: number) => Promise<void>) | undefined
  >
  isStored: (sync: CheckInDraftSync, snapshot: CheckInDraftSnapshot) => boolean
}

/** Swaps the draft on the page for the server version, or for one kept on the device or by a conflict. */
export function useCheckInLocalDraft({
  syncRef,
  draftRef,
  recordRef,
  setDraft,
  dropWaitingSave,
  triggerAutoSave,
  onServerDraftSavedRef,
  isStored,
}: Options) {
  const replaceDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, revision: number) => {
      dropWaitingSave()
      const sync = syncRef.current
      takeRecord(sync, snapshot, revision)
      sync.unsent = null
      sync.refused = null
      sync.refusalShown = null
      sync.unanswered.current = []
      draftRef.current = snapshot
      setDraft(snapshot)
    },
    [draftRef, dropWaitingSave, setDraft, syncRef],
  )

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

  const sendRestored = useCallback(
    (draft: CheckInDraftSnapshot, baseRevision: number) => {
      const sync = syncRef.current
      sync.unsent = { baseRevision }
      sync.hydrateFromServer = false
      draftRef.current = draft
      setDraft(draft)
      void triggerAutoSave(draft, { immediate: true })
    },
    [draftRef, setDraft, syncRef, triggerAutoSave],
  )

  /**
   * A draft stored on the device that the server lacks: keep it unsent and send it (AUT-3901). On a page with a newer
   * record it goes on top of that one. False when the user has to decide: both sides changed a field, or the
   * device copy does not say what it was typed on.
   */
  const restoreLocalDraft = useCallback(
    (local: LocalCheckInDraft, typedOn: number) => {
      const sync = syncRef.current
      if (typedOn >= sync.revision) {
        adoptBasis(sync, local.basis, typedOn)
        sendRestored(local.draft, typedOn)
        return true
      }
      const result = mergeLocalDraft(sync, local)
      if (!result || result.conflict) return false
      if (holdsDraft(sync, result.merged)) void onServerDraftSavedRef.current?.(result.merged, sync.revision)
      else sendRestored(result.merged, sync.revision)
      return true
    },
    [onServerDraftSavedRef, sendRestored, syncRef],
  )

  /**
   * The user chose the own draft in a conflict: it wins where both sides changed a field. A field the user never
   * touched keeps the value of the server.
   */
  const reapplyLocalDraft = useCallback(
    (local: LocalCheckInDraft, revision: number) => {
      sendRestored(mergeLocalDraft(syncRef.current, local)?.merged ?? local.draft, revision)
    },
    [sendRestored, syncRef],
  )

  return { replaceDraft, restoreLocalDraft, reapplyLocalDraft, settleWithoutServer }
}
