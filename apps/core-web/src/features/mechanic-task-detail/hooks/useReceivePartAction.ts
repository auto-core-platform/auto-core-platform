import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCancelPartRequest, useReceivePart } from '@/api/mechanic'
import { getErrorMessage } from '@/lib/error-utils'

export function useReceivePartAction(taskId: string) {
  const { t } = useTranslation('workshop')
  const receivePart = useReceivePart()
  const cancelRequest = useCancelPartRequest()

  const handleReceive = async (lineItemId: string) => {
    try {
      await receivePart.mutateAsync({ taskId, lineItemId })
      toast.success(t('mechanic.taskDetail.parts.receiveToast.success'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('mechanic.taskDetail.parts.receiveToast.failed')))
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
    handleCancelRequest,
    cancelingLineId: cancelRequest.isPending ? cancelRequest.variables.lineItemId : null,
    receivingLineId: receivePart.isPending ? receivePart.variables.lineItemId : null,
  }
}
