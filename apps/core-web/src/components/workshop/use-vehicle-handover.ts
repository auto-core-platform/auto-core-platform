import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { boardKeys, workshopKeys } from '@/api/workshop'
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

/** With open safety defects the server refuses: ask, then send the handover with the answer (AUT-3197). */
async function handOverAskingForSafetyAnswer(orderId: string) {
  try {
    return await handOverWorkshopVehicle(orderId)
  } catch (error) {
    if (getErrorCode(error) !== SAFETY_DEFECT_ANSWER_REQUIRED_CODE) throw error
    const answer = await askSafetyAnswer(orderId)
    return answer ? handOverWorkshopVehicle(orderId, answer) : null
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
