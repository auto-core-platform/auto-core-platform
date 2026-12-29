import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReplaceWorkshopTaskLineItems, workshopKeys } from '@/api/workshop'
import { partSuccessorsKey, type PartSuccessor } from '@/api/workshop-part-successors'
import type { WorkshopOrder } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import { buildApiLineItemsPayload, type TaskLineItemInput } from '@/pages/workshop/hooks/useWorkshopTaskLineItems'
import { replaceLineWithSuccessor } from './replace-with-successor'

/** "Durch Nachfolger ersetzen": the old line goes, the successor takes its place; the server moves the reservation. */
export function useReplaceWithSuccessor(orderId: string) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const { mutateAsync, isPending } = useReplaceWorkshopTaskLineItems()

  const replace = useCallback(
    async (lineId: string, successor: PartSuccessor) => {
      const order = queryClient.getQueryData<WorkshopOrder>(workshopKeys.order(orderId))
      const task = order?.tasks?.find((candidate) => candidate.lineItems?.some((line) => line.id === lineId))
      if (!task) return
      const lines = replaceLineWithSuccessor((task.lineItems ?? []) as TaskLineItemInput[], lineId, successor)
      try {
        await mutateAsync({
          orderId,
          taskId: task.id,
          expectedLineItemsVersion: task.lineItemsVersion ?? 0,
          items: buildApiLineItemsPayload(lines),
        })
        toast.success(t('partSuccessor.replaced', { sku: successor.supplierPartNumber }))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('partSuccessor.failed')))
      }
      // Also after a refusal: the lines on screen are then likely stale.
      void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.pickAvailability(orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
      void queryClient.invalidateQueries({ queryKey: partSuccessorsKey(orderId) })
    },
    [mutateAsync, orderId, queryClient, t],
  )

  return { replace, isPending }
}
