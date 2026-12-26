import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { toastCustomerSaved } from '@/components/customers/customer-values'
import { getErrorMessage } from '@/lib/error-utils'

type Props = { customerId: string; orderNumber: boolean; approval: boolean }

function Requirement({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className='flex min-h-11 items-center gap-2'>
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className='flex min-h-11 items-center font-normal'>
        {label}
      </Label>
    </div>
  )
}

/** AUT-4588: customer master of a payer (leasing or fleet company): what its invoices need. */
export function CustomerPayerRequirements({ customerId, orderNumber, approval }: Props) {
  const { t } = useTranslation('customers')
  const update = useUpdateCustomer()
  const [draft, setDraft] = useState({ orderNumber, approval })
  // A value saved by somebody else replaces the draft, so a save never sends a box the user did not see.
  useEffect(() => setDraft({ orderNumber, approval }), [orderNumber, approval])
  const unchanged = draft.orderNumber === orderNumber && draft.approval === approval

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const result = await update.mutateAsync({
        id: customerId,
        data: { requires_order_number: draft.orderNumber, requires_approval: draft.approval },
        seen: { requires_order_number: orderNumber, requires_approval: approval },
      })
      toastCustomerSaved(result, t('payerRequirements.saved'), t('conflict.kept'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('payerRequirements.saveFailed')))
    }
  }

  return (
    <form className='space-y-1 border-t pt-2' onSubmit={(event) => void submit(event)} data-testid='customer-payer-requirements'>
      <span className='text-sm font-medium'>{t('payerRequirements.title')}</span>
      <Requirement
        id='requires-order-number'
        label={t('payerRequirements.orderNumber')}
        checked={draft.orderNumber}
        onChange={(next) => setDraft((current) => ({ ...current, orderNumber: next }))}
      />
      <Requirement
        id='requires-approval'
        label={t('payerRequirements.approval')}
        checked={draft.approval}
        onChange={(next) => setDraft((current) => ({ ...current, approval: next }))}
      />
      <Button type='submit' variant='outline' className='min-h-11' disabled={unchanged || update.isPending}>
        {t('payerRequirements.save')}
      </Button>
    </form>
  )
}
