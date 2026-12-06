import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReceivePart } from '@/api/mechanic'
import { getErrorMessage } from '@/lib/error-utils'

export function useReceivePartAction(taskId: string) {
  const { t } = useTranslation('workshop')
  const receivePart = useReceivePart()

  const handleReceive = async (lineItemId: string) => {
    try {
      await receivePart.mutateAsync({ taskId, lineItemId })
      toast.success(t('mechanic.taskDetail.parts.receiveToast.success'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('mechanic.taskDetail.parts.receiveToast.failed')))
    }
  }

  return {
    handleReceive,
    receivingLineId: receivePart.isPending ? receivePart.variables.lineItemId : null,
  }
}
