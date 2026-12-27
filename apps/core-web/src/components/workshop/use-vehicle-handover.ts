import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { boardKeys, fetchLatestWorkshopOrder, workshopKeys } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { handOverWorkshopVehicle, revertWorkshopVehicleHandover } from '@/api/workshop-ready-email'
import { canRevertVehicleHandover } from '@/features/actions/work-order-handover-actions'
import { dashboardWidgetKeys } from '@/features/dashboard-widgets/dashboard-widget-keys'
import { askSafetyAnswer } from '@/features/workshop/safety-defect/ask-safety-answer'
import { SAFETY_DEFECT_ANSWER_REQUIRED_CODE } from '@/features/workshop/safety-defect/safety-answer'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { toastSuccessWithUndo } from '@/lib/toast-actions'

export type VehicleHandoverVariables = {
  orderId: string
  /** Decides whether the toast offers the undo: an invoiced order refuses it. */
  orderStatus: string
  /** Plate (or make and model) named in the toast, so a wrong car is noticed. */
  vehicleLabel: string
}

function useRefreshHandover() {
  const queryClient = useQueryClient()
  return useCallback(
    async (orderId: string) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
        queryClient.invalidateQueries({ queryKey: boardKeys.active() }),
        // "Fertig zur Abholung" on the dashboard and in the list counts the handover (AUT-2849).
        queryClient.invalidateQueries({ queryKey: dashboardWidgetKeys.source('workshop-orders') }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.orders() }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.orderCappedCounts() }),
      ])
    },
    [queryClient],
  )
}

/** Takes a handover back and refreshes the order, the board and the order counts (AUT-3750). */
export function useVehicleHandoverRevert() {
  const { t } = useTranslation('workshop')
  const refresh = useRefreshHandover()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'vehicle-handover-revert'],
    mutationFn: (orderId: string) => revertWorkshopVehicleHandover(orderId),
    onSuccess: async (_result, orderId) => {
      toast.success(t('handover.reverted'))
      await refresh(orderId)
    },
    onError: (error: unknown) => {
      toast.error(getErrorMessage(error, t('handover.revertError')))
    },
  })
}

/** Asks "Kunde informiert?" for the defects of this order, then hands over; null when cancelled. */
async function askThenHandOver(order: WorkshopOrder) {
  const answer = await askSafetyAnswer(order)
  return answer ? handOverWorkshopVehicle(order.id, answer) : null
}

/**
 * With open safety defects, asks before sending, so the browser sees no refused request. The 409 of the server stays
 * the backstop for a defect reported after the order was loaded (AUT-3197).
 */
async function handOverAskingForSafetyAnswer(orderId: string) {
  const order = await fetchLatestWorkshopOrder(orderId)
  if (order.openSafetyDefects?.length) return askThenHandOver(order)
  try {
    return await handOverWorkshopVehicle(orderId)
  } catch (error) {
    if (getErrorCode(error) !== SAFETY_DEFECT_ANSWER_REQUIRED_CODE) throw error
    return askThenHandOver(await fetchLatestWorkshopOrder(orderId))
  }
}

/** Records the vehicle handover of an order; the toast names the car and offers "Rückgängig" (AUT-2650, AUT-3750). */
export function useVehicleHandover() {
  const { t } = useTranslation('workshop')
  const refresh = useRefreshHandover()
  const { mutate: revert } = useVehicleHandoverRevert()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'vehicle-handover'],
    mutationFn: ({ orderId }: VehicleHandoverVariables) => handOverAskingForSafetyAnswer(orderId),
    onSuccess: async (result, { orderId, orderStatus, vehicleLabel }) => {
      // Cancelled at "Kunde informiert?": nothing was handed over.
      if (result === null) return
      const message = t('handover.success', { vehicle: vehicleLabel })
      if (canRevertVehicleHandover({ orderId, orderStatus, handedOverAt: new Date() })) {
        toastSuccessWithUndo(message, t('handover.undo'), () => revert(orderId))
      } else {
        toast.success(message)
      }
      await refresh(orderId)
    },
    onError: (error: unknown) => {
      toast.error(getErrorMessage(error, t('handover.error')))
    },
  })
}
