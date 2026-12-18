import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { boardKeys, workshopKeys } from '@/api/workshop'
import { handOverWorkshopVehicle } from '@/api/workshop-ready-email'
import { getErrorMessage } from '@/lib/error-utils'

/** Records the vehicle handover of an order, refreshes the order and the board and reports the result as a toast (AUT-2650). */
export function useVehicleHandover() {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'vehicle-handover'],
    mutationFn: (orderId: string) => handOverWorkshopVehicle(orderId),
    onSuccess: async (_result, orderId) => {
      toast.success(t('handover.success'))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
        queryClient.invalidateQueries({ queryKey: boardKeys.active() }),
      ])
    },
    onError: (error: unknown) => {
      toast.error(getErrorMessage(error, t('handover.error')))
    },
  })
}
