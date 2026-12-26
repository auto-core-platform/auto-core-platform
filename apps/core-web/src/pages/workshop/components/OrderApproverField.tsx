import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'

type ApproverKind = NonNullable<WorkshopOrder['approver_kind']>

function contactValue(order: WorkshopOrder) {
  const contact = order.approver_customer
  if (!contact) return null
  return { id: contact.id, name: getCustomerDisplayName(contact) ?? '' }
}

function useSaveApprover(orderId: string) {
  const { t } = useTranslation('workshop')
  const update = useUpdateWorkshopOrder()
  const save = async (approverKind: ApproverKind, approverCustomerId?: string) => {
    try {
      await update.mutateAsync({ id: orderId, approverKind, approverCustomerId })
      toast.success(t('payerApproval.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('payerApproval.saveFailed')))
    }
  }
  return { save, pending: update.isPending }
}

/** "Wer gibt frei?": the estimate goes to this customer (AUT-4588). "Another contact" saves once one is picked. */
export function OrderApproverField({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const { save, pending } = useSaveApprover(order.id)
  const [choosingContact, setChoosingContact] = useState(false)
  const stored = order.approver_kind ?? 'CUSTOMER'
  const kind: ApproverKind = choosingContact ? 'CONTACT' : stored

  const choose = (next: ApproverKind) => {
    setChoosingContact(next === 'CONTACT')
    if (next !== 'CONTACT') void save(next)
  }

  return (
    <div className='space-y-1'>
      <Label htmlFor='order-approver' className='text-muted-foreground'>
        {t('payerApproval.approver')}
      </Label>
      <select
        id='order-approver'
        className={cn('min-h-11 w-full rounded-md border border-input bg-background px-3', mobileNativeSelectClass)}
        value={kind}
        disabled={pending}
        onChange={(event) => choose(event.target.value as ApproverKind)}
      >
        <option value='CUSTOMER'>{t('payerApproval.approverCustomer')}</option>
        {(order.bill_to_customer_id || kind === 'PAYER') && <option value='PAYER'>{t('payerApproval.approverPayer')}</option>}
        <option value='CONTACT'>{t('payerApproval.approverContact')}</option>
      </select>
      {kind === 'CONTACT' && (
        <BillToCustomerPicker
          testId='order-approver-contact'
          value={contactValue(order)}
          disabled={pending}
          onChange={(next) => {
            if (!next) return
            setChoosingContact(false)
            void save('CONTACT', next.id)
          }}
          labels={{
            none: t('payerApproval.noContact'),
            search: t('orderParties.search'),
            loading: t('orderParties.loading'),
            empty: t('orderParties.empty'),
            clear: t('orderParties.clear'),
            ariaLabel: t('payerApproval.approverContact'),
          }}
        />
      )}
    </div>
  )
}
