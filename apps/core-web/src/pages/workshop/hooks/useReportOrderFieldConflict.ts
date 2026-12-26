import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { WorkshopOrder } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { OrderFieldConflict } from '../order-field-conflict'
import { addOrderFieldConflict, isOrderOnScreen } from '../order-field-conflict-store'

/** Keeps a refused edit; when its order page is no longer open, a toast says so and leads back to it (AUT-4018). */
export function useReportOrderFieldConflict(order: Pick<WorkshopOrder, 'id' | 'order_number'>) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()

  return (conflict: OrderFieldConflict) => {
    addOrderFieldConflict(order.id, conflict)
    if (isOrderOnScreen(order.id)) return
    const field = t(`orderDetail.fieldLabels.${conflict.field}`)
    toast.error(t('orderDetail.conflict.unsaved', { record: order.order_number, field }), {
      id: `order-conflict-${order.id}-${conflict.field}-${conflict.taskId ?? ''}`,
      duration: Infinity,
      action: {
        label: t('orderDetail.conflict.open'),
        onClick: () => void navigate(APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id)),
      },
    })
  }
}
