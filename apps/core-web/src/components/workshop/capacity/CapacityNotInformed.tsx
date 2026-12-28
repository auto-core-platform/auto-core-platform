import * as React from 'react'
import { BellOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopCapacityOrder } from '@/api/workshop'
import { PlannerRescheduleNoticeContext } from '@/components/workshop/planner/planner-reschedule-notice'
import { canInformRescheduledCustomer } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { CapacityReadOnlyContext } from '@/features/workshop/capacity/capacity-read-only'

/** "Kunde nicht informiert" on a chip; who may inform the customer opens the dialog from it (AUT-3844). */
export function CapacityNotInformed({ order }: { order: WorkshopCapacityOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const readOnly = React.useContext(CapacityReadOnlyContext)
  const openNotice = React.useContext(PlannerRescheduleNoticeContext)
  if (!order.customerNotInformed) return null

  const label = (
    <>
      <BellOff className="size-3 shrink-0" aria-hidden />
      <span className="break-words">{t('capacity.chip.customerNotInformed')}</span>
    </>
  )
  const className = 'flex items-center gap-1 px-1.5 text-left text-xs font-medium text-warning'

  if (readOnly || !openNotice || !canInformRescheduledCustomer(access)) {
    return (
      <span data-testid="capacity-chip-not-informed" className={className}>
        {label}
      </span>
    )
  }
  return (
    <button
      type="button"
      data-testid="capacity-chip-not-informed"
      data-action-id={ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer}
      title={t('planner.bookingMenu.informCustomer')}
      className={`${className} min-h-11 w-full rounded-md underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      onClick={() =>
        openNotice({ orderId: order.orderId, orderNumber: order.orderNumber, customerName: order.customerName })
      }
    >
      {label}
    </button>
  )
}
