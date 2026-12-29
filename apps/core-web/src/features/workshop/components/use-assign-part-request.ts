import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAssignWorkshopPartRequest, useUndoWorkshopPartRequestAssignment } from '@/api/workshop-part-requests'
import { getErrorMessage } from '@/lib/error-utils'

/** Links an article to a part request; the success toast offers "Rückgängig" (AUT-4110). */
export function useAssignPartRequest(lineItemId: string, onAssigned: () => void) {
  const { t } = useTranslation('workshop')
  const assign = useAssignWorkshopPartRequest()
  const { mutateAsync: undoAssignment } = useUndoWorkshopPartRequestAssignment()

  // The dialog is gone by the time of the click, so this awaits the mutation instead of using its callbacks.
  const undo = async () => {
    try {
      await undoAssignment({ lineItemId })
      toast.success(t('pick.requests.undone'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('pick.requests.undoFailed')))
    }
  }

  const pick = (catalogItemId: string) => {
    assign.mutate(
      { lineItemId, catalogItemId },
      {
        onSuccess: () => {
          toast.success(t('pick.requests.assigned'), {
            action: { label: t('pick.requests.undo'), onClick: () => void undo() },
            actionButtonStyle: { minHeight: 44 },
            duration: 10_000,
          })
          onAssigned()
        },
        onError: (error) => toast.error(getErrorMessage(error, t('pick.requests.assignFailed'))),
      },
    )
  }

  return { pick, isPending: assign.isPending }
}
