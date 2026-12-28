import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder, workshopKeys, workshopOrderDetailQueryOptions } from '@/api/workshop'
import { planMoveSchedule, startingAt, type CapacityMoveRequest } from '@/features/workshop/capacity/capacity-move'
import { moveErrorMessage } from '@/features/workshop/capacity/capacity-move-error'

/** Moves an order to another bay and/or day; the API scopes the order to the active tenant and site. */
export function useCapacityOrderMove(timezone: string, today: string) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const updateOrder = useUpdateWorkshopOrder()
  const [movingId, setMovingId] = React.useState<string | null>(null)

  const move = React.useCallback(
    async ({ orderId, bayId, targetDate, startIso: laterStartIso }: CapacityMoveRequest) => {
      setMovingId(orderId)
      try {
        const order = await queryClient.fetchQuery({ ...workshopOrderDetailQueryOptions(orderId), staleTime: 0 })
        const targetBayId = bayId ?? order.bayId
        if (!targetBayId || !order.scheduledStartAt || !order.scheduledEndAt) {
          toast.error(t('capacity.move.failed'))
          return
        }
        const current = { startIso: order.scheduledStartAt, endIso: order.scheduledEndAt }
        const { startIso, endIso } = laterStartIso
          ? startingAt(current, laterStartIso)
          : planMoveSchedule(current, { targetDate, timezone, today, nowMs: Date.now() })
        await updateOrder.mutateAsync({
          id: orderId,
          bayId: targetBayId,
          scheduledStartAt: startIso,
          scheduledEndAt: endIso,
        })
        await queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'capacity'] })
        toast.success(t('capacity.move.done'))
      } catch (error) {
        toast.error(moveErrorMessage(error, t, timezone))
      } finally {
        setMovingId(null)
      }
    },
    [queryClient, t, timezone, today, updateOrder],
  )

  return { move, movingId }
}
