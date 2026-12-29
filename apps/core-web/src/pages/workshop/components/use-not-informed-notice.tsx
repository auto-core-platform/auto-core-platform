import * as React from 'react'
import { BellOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { PlannerRescheduleNoticeDialog } from '@/components/workshop/planner/PlannerRescheduleNoticeDialog'
import type { RescheduleNoticeTarget } from '@/components/workshop/planner/planner-reschedule-notice'
import { canInformRescheduledCustomer } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatCustomerName } from '@/lib/format-customer-name'

export const NOT_INFORMED_NOTICE_ID = 'not-informed'

/** "Kunde nicht informiert" on the order page, settled right there (AUT-4125). */
export function useNotInformedNotice(order: WorkshopOrder): { notices: DocumentNotice[]; dialog: React.ReactNode } {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  // Kept here, not in the line: the line leaves with the marker while the dialog is still closing.
  const [target, setTarget] = React.useState<RescheduleNoticeTarget | null>(null)
  const dialog = <PlannerRescheduleNoticeDialog target={target} onClose={() => setTarget(null)} />
  if (order.status !== 'SCHEDULED' || !order.reschedule_notice_from_start_at) return { notices: [], dialog }

  const open = () =>
    setTarget({
      orderId: order.id,
      orderNumber: order.order_number ?? order.id,
      customerName: order.customer ? formatCustomerName(order.customer) : null,
    })
  const notice: DocumentNotice = {
    id: NOT_INFORMED_NOTICE_ID,
    tone: 'warning',
    content: (
      <span className="flex min-h-8 items-center gap-2 font-medium" data-testid="order-not-informed">
        <BellOff className="size-4 shrink-0 text-warning" aria-hidden="true" />
        {t('capacity.chip.customerNotInformed')}
      </span>
    ),
    action: canInformRescheduledCustomer(access) ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={SIDE_ACTION}
        data-action-id={ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer}
        onClick={open}
      >
        {t('planner.bookingMenu.informCustomer')}
      </Button>
    ) : undefined,
  }
  return { notices: [notice], dialog }
}
