import { useTranslation } from 'react-i18next'

import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { can } from '@/access/access'
import { useActionAccess } from '@/features/actions/use-action-access'
import { LoanerBookingOrderField } from './LoanerBookingOrderField'
import { canInvoiceSeparately, type LoanerReturnCostForm } from './loaner-return-cost'
import { useBillableCustomerOrders } from './use-billable-customer-orders'

export type LoanerReturnBilling = {
  /** Order chosen in the dialog; empty = keep the booking's link. */
  orderId: string
  /** Create the invoice draft right after the return. */
  ownInvoice: boolean
}

type Props = {
  preview: LoanerReturnCostPreview
  costForm: LoanerReturnCostForm
  value: LoanerReturnBilling
  onChange: (value: LoanerReturnBilling) => void
}

/** A return whose cost would reach no order offers to link one or to invoice it on its own. */
export function LoanerReturnBillingFields({ preview, costForm, value, onChange }: Props) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const unbooked = !preview.workshopOrderId || preview.orderInvoiced
  const { orders, loading } = useBillableCustomerOrders(unbooked ? (preview.customerId ?? undefined) : undefined)
  if (!unbooked) return null

  const offerInvoice = canInvoiceSeparately(costForm, value.orderId) && can(access, 'sales.order.invoice')

  return (
    <div className='space-y-3'>
      <LoanerBookingOrderField
        label={t('loaner.linkOrder.field')}
        customerId={preview.customerId ?? undefined}
        orders={orders.filter((order) => order.id !== preview.workshopOrderId)}
        loading={loading}
        value={value.orderId}
        onChange={(orderId) => onChange({ ...value, orderId })}
      />
      {offerInvoice ? (
        <label className='flex min-h-11 items-center gap-2 text-sm'>
          <input
            type='checkbox'
            className='h-5 w-5'
            checked={value.ownInvoice}
            onChange={(event) => onChange({ ...value, ownInvoice: event.target.checked })}
          />
          {t('loaner.cost.ownInvoice')}
        </label>
      ) : null}
    </div>
  )
}
