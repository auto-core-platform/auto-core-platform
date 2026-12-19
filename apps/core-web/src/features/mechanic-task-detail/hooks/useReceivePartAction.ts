import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCancelPartRequest, useReceiveAllParts, useReceivePart } from '@/api/mechanic'
import { getErrorMessage, getHttpErrorStatus } from '@/lib/error-utils'

export function useReceivePartAction(taskId: string) {
  const { t } = useTranslation('workshop')
  const receivePart = useReceivePart()
  const receiveAll = useReceiveAllParts()
  const cancelRequest = useCancelPartRequest()

  /** AUT-2705: a missing reservation (404) gets its own clear text instead of the generic "not found". */
  const receiveFailureMessage = (error: unknown) =>
    getHttpErrorStatus(error) === 404
      ? t('mechanic.taskDetail.parts.receiveToast.notFound')
      : getErrorMessage(error, t('mechanic.taskDetail.parts.receiveToast.failed'))

  const handleReceive = async (lineItemId: string) => {
    try {
      await receivePart.mutateAsync({ taskId, lineItemId })
      toast.success(t('mechanic.taskDetail.parts.receiveToast.success'))
    } catch (error: unknown) {
      toast.error(receiveFailureMessage(error))
    }
  }

  const handleReceiveAll = async () => {
    try {
      await receiveAll.mutateAsync({ taskId })
      toast.success(t('mechanic.taskDetail.parts.receiveAllToast.success'))
    } catch (error: unknown) {
      toast.error(receiveFailureMessage(error))
    }
  }

  const handleCancelRequest = async (lineItemId: string) => {
    try {
      await cancelRequest.mutateAsync({ taskId, lineItemId })
      toast.success(t('partBlockers.cancelled'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('partBlockers.cancelFailed')))
    }
  }

  return {
    handleReceive,
    handleReceiveAll,
    receivingAll: receiveAll.isPending,
    handleCancelRequest,
    cancelingLineId: cancelRequest.isPending ? cancelRequest.variables.lineItemId : null,
    receivingLineId: receivePart.isPending ? receivePart.variables.lineItemId : null,
  }
}
