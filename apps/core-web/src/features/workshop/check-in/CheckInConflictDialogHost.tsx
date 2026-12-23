import { useState, type MutableRefObject } from 'react'
import { toast } from 'sonner'
import { updateWorkshopCheckInDraft, type useWorkshopCheckIn } from '@/api/workshop-check-in'
import { CheckInConflictDialog } from './CheckInConflictDialog'
import { buildUpdatePayload, draftFromCheckIn, withoutMedia, type CheckInDraftSnapshot } from './check-in-draft'
import { describeWorkshopCheckInError } from './check-in-errors'
import type { useCheckInOffline } from './useCheckInOffline'

type Props = {
  open: boolean
  completedRemotely: boolean
  orderId: string
  localDraftRef: MutableRefObject<CheckInDraftSnapshot | null>
  checkInQuery: Pick<ReturnType<typeof useWorkshopCheckIn>, 'refetch'>
  replaceDraft: (draft: CheckInDraftSnapshot, revision: number) => void
  restoreLocalDraft: (draft: CheckInDraftSnapshot, baseRevision: number) => void
  offline: Pick<ReturnType<typeof useCheckInOffline>, 'discardLocalDraft' | 'markDraftSynced' | 'pendingPhotoIds'>
  onClose: () => void
}

export function CheckInConflictDialogHost({
  open,
  completedRemotely,
  orderId,
  localDraftRef,
  checkInQuery,
  replaceDraft,
  restoreLocalDraft,
  offline,
  onClose,
}: Props) {
  const [resolving, setResolving] = useState(false)

  const showServerVersion = async () => {
    localDraftRef.current = null
    const fresh = await checkInQuery.refetch()
    if (fresh.data) {
      replaceDraft(draftFromCheckIn(fresh.data), fresh.data.revision)
    }
  }

  const keepServer = async () => {
    await showServerVersion()
    await offline.discardLocalDraft()
  }

  const discardLocal = async () => {
    await offline.discardLocalDraft()
    await showServerVersion()
  }

  const reapplyLocal = async () => {
    const snapshot = localDraftRef.current
    const fresh = await checkInQuery.refetch()
    if (!snapshot || !fresh.data) return
    // Links to photos still queued would be refused; they follow after the upload.
    const sent = withoutMedia(snapshot, await offline.pendingPhotoIds())
    const updated = await updateWorkshopCheckInDraft(orderId, {
      ...buildUpdatePayload(fresh.data.revision, sent),
    })
    replaceDraft(draftFromCheckIn(updated), updated.revision)
    localDraftRef.current = null
    if (sent === snapshot) await offline.markDraftSynced(snapshot)
    else restoreLocalDraft(snapshot, updated.revision)
    await checkInQuery.refetch()
  }

  /**
   * The dialog stays until the draft is replaced: whatever is typed before that would be lost without a word.
   * Offline the server version only comes with the network, so the page is not held back for it.
   */
  const holdPageDuring = async (resolve: () => Promise<void>) => {
    const holdPage = navigator.onLine
    if (!holdPage) onClose()
    setResolving(true)
    try {
      await resolve()
    } catch (error: unknown) {
      toast.error(describeWorkshopCheckInError(error))
    } finally {
      setResolving(false)
      if (holdPage) onClose()
    }
  }

  return (
    <CheckInConflictDialog
      open={open}
      completedRemotely={completedRemotely}
      resolving={resolving}
      onKeepServer={() => void holdPageDuring(keepServer)}
      onReapplyLocal={() => void holdPageDuring(reapplyLocal)}
      onDiscardLocal={() => void holdPageDuring(discardLocal)}
    />
  )
}
