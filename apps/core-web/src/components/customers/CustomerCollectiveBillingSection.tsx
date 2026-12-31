import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateCustomerCollectiveBilling } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { toastCustomerSaved } from './customer-values'
import { useCanEditCollectiveBilling } from './use-can-edit-collective-billing'

type Props = { customerId: string; enabled: boolean }

/** AUT-4526: "Sammelrechnung monatlich" for counter sales. */
export function CustomerCollectiveBillingSection(props: Props) {
  const canEdit = useCanEditCollectiveBilling()
  return canEdit ? <CollectiveBillingEditor {...props} /> : <CollectiveBillingReadOnly enabled={props.enabled} />
}

function CollectiveBillingReadOnly({ enabled }: Pick<Props, 'enabled'>) {
  const { t } = useTranslation('customers')
  return (
    <div className='space-y-1 border-t pt-2' data-testid='customer-collective-billing-readonly'>
      <div className='flex items-center gap-2'>
        <span className='text-sm font-medium'>{t('collectiveBilling.label')}</span>
        <InfoHint label={t('dialog.paymentTerms.readOnlyHintLabel')}>{t('dialog.paymentTerms.readOnlyHint')}</InfoHint>
      </div>
      <p className='text-sm'>{t(enabled ? 'conflict.yes' : 'conflict.no')}</p>
    </div>
  )
}

function CollectiveBillingEditor({ customerId, enabled }: Props) {
  const { t } = useTranslation('customers')
  const update = useUpdateCustomerCollectiveBilling()
  const [draft, setDraft] = useState(enabled)
  // A value saved by somebody else replaces the draft, so a save never sends a box the user did not see.
  useEffect(() => setDraft(enabled), [enabled])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const result = await update.mutateAsync({
        id: customerId,
        data: { counter_collective_billing: draft },
        seen: { counter_collective_billing: enabled },
      })
      toastCustomerSaved(result, t('collectiveBilling.saved'), t('conflict.kept'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('collectiveBilling.saveFailed')))
    }
  }

  return (
    <form className='space-y-1 border-t pt-2' onSubmit={(event) => void submit(event)} data-testid='customer-collective-billing'>
      <div className='flex min-h-11 items-center gap-2'>
        <Checkbox id='counter-collective-billing' checked={draft} onCheckedChange={(next) => setDraft(next === true)} />
        <Label htmlFor='counter-collective-billing' className='flex min-h-11 items-center font-normal'>
          {t('collectiveBilling.label')}
        </Label>
      </div>
      <Button type='submit' variant='outline' className='min-h-11' disabled={draft === enabled || update.isPending}>
        {t('collectiveBilling.save')}
      </Button>
    </form>
  )
}
