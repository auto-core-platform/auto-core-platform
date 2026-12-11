import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderRescheduleNoticeActions,
  type WorkOrderRescheduleNoticeActionContext,
  type WorkOrderRescheduleNoticeActionRecord,
} from '@/features/actions/work-order-reschedule-notice-actions'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { PlannerRescheduleNoticeDialog } from './planner/PlannerRescheduleNoticeDialog'
import type { RescheduleNoticeTarget } from './planner/planner-reschedule-notice'

/**
 * Hosts the "Kunde informieren" dialog on the order page so Cmd+K reaches an open reschedule case
 * (`?action=workOrder.informRescheduledCustomer`), like the planner card menu does (AUT-2078).
 */
export function WorkshopRescheduleNoticeHost({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const [target, setTarget] = useState<RescheduleNoticeTarget | null>(null)
  const actions = useMemo(() => createWorkOrderRescheduleNoticeActions(t), [t])
  const record = useMemo<WorkOrderRescheduleNoticeActionRecord>(
    () => ({ orderId: order.id, customerNotInformed: order.reschedule_notice_from_start_at != null }),
    [order.id, order.reschedule_notice_from_start_at],
  )
  const open = useCallback(
    () =>
      setTarget({
        orderId: order.id,
        orderNumber: order.order_number ?? order.id,
        customerName: order.customer ? (getCustomerDisplayName(order.customer) ?? null) : null,
      }),
    [order],
  )
  const runContext = useMemo<WorkOrderRescheduleNoticeActionContext>(
    () => ({ navigate, page: { open } }),
    [navigate, open],
  )
  useRegistryActionParam(actions, record, runContext, access)

  return <PlannerRescheduleNoticeDialog target={target} onClose={() => setTarget(null)} />
}
