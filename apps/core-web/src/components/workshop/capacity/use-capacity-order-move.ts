import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder, workshopKeys, workshopOrderDetailQueryOptions } from '@/api/workshop'
import { clampStartToNow, dayDeltaToDate, shiftSchedule, type CapacityMoveRequest } from '@/features/workshop/capacity/capacity-move'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { getErrorStatus, getPermissionAwareErrorMessage } from '@/lib/error-utils'

/** Moves an order to another bay and/or day; the API scopes the order to the active tenant and site. */
export function useCapacityOrderMove(timezone: string, today: string) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const updateOrder = useUpdateWorkshopOrder()
  const [movingId, setMovingId] = React.useState<string | null>(null)

  const move = React.useCallback(
    async ({ orderId, bayId, targetDate }: CapacityMoveRequest) => {
      setMovingId(orderId)
      try {
        const order = await queryClient.fetchQuery({ ...workshopOrderDetailQueryOptions(orderId), staleTime: 0 })
        const targetBayId = bayId ?? order.bayId
        if (!targetBayId || !order.scheduledStartAt || !order.scheduledEndAt) {
          toast.error(t('capacity.move.failed'))
          return
        }
        const dayDelta = targetDate ? dayDeltaToDate(order.scheduledStartAt, targetDate, timezone) : 0
        const shifted = shiftSchedule(order.scheduledStartAt, order.scheduledEndAt, dayDelta, timezone)
        // A start moved onto today may not lie in the past (the API refuses it); an unchanged start may.
        const startChanged = shifted.startIso !== new Date(order.scheduledStartAt).toISOString()
        const landsOnToday = startChanged && formatLocalDate(new Date(shifted.startIso), timezone) === today
        const { startIso, endIso } = landsOnToday
          ? clampStartToNow(shifted.startIso, shifted.endIso, Date.now())
          : shifted
        await updateOrder.mutateAsync({
          id: orderId,
          bayId: targetBayId,
          scheduledStartAt: startIso,
          scheduledEndAt: endIso,
        })
        await queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'capacity'] })
        toast.success(t('capacity.move.done'))
      } catch (error) {
        toast.error(
          getErrorStatus(error) === 409
            ? t('capacity.move.occupied')
            : getPermissionAwareErrorMessage(error, t('capacity.move.failed')),
        )
      } finally {
        setMovingId(null)
      }
    },
    [queryClient, t, timezone, today, updateOrder],
  )

  return { move, movingId }
}
