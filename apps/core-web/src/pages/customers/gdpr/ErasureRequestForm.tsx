import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRequestCustomerErasure } from '@/api/customer-gdpr'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { viennaToday } from '@/lib/remaining-days'

const RECEIVED_ON_ID = 'customer-gdpr-received-on'
const REASON_ID = 'customer-gdpr-request-reason'
/** The server refuses older receipt days: the GDPR applies from this one. */
const EARLIEST_RECEIVED_ON = '2018-05-25'

/**
 * Confirmation of "Löschung vormerken". The reply deadline counts from the date of receipt and cannot be corrected
 * later, so nothing is sent while the date is missing, incomplete or out of range.
 */
export function ErasureRequestForm({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const { t } = useTranslation('customers')
  const request = useRequestCustomerErasure(customerId)
  const today = viennaToday()
  const [receivedOn, setReceivedOn] = useState(today)
  const [invalid, setInvalid] = useState(false)
  const reason = invalid || !receivedOn ? t('erasure.receivedOnReason') : null

  const submit = async () => {
    if (reason !== null || request.isPending) return
    try {
      await request.mutateAsync(receivedOn)
      toast.success(t('erasure.requestSuccess'))
      onClose()
    } catch (failure: unknown) {
      toast.error(getErrorMessage(failure, t('erasure.requestFailed')))
    }
  }

  return (
    <form noValidate className='space-y-4' data-testid='gdpr-request-confirm' onSubmit={guardDateSubmit(() => void submit())}>
      <p className='text-sm font-medium'>{t('erasure.requestWarning')}</p>
      <div className='space-y-1.5'>
        <Label htmlFor={RECEIVED_ON_ID} className={REQUIRED_LABEL_CLASS}>{t('erasure.receivedOn')}</Label>
        <DateField
          id={RECEIVED_ON_ID}
          required
          value={receivedOn}
          minDate={EARLIEST_RECEIVED_ON}
          maxDate={today}
          onChange={setReceivedOn}
          onInvalidChange={setInvalid}
        />
      </div>
      <DialogFooter className='gap-2 sm:flex-wrap sm:space-x-0'>
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>
          {t('erasure.cancelRequest')}
        </Button>
        <div className='flex flex-col items-stretch gap-1'>
          <Button
            type='submit'
            className='min-h-11'
            disabled={reason !== null || request.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            data-testid='gdpr-erasure-request-confirm-btn'
            data-action-id={ENTITY_ACTION_IDS.customerGdprRequestErasure}
          >
            {t('erasure.confirmRequest')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}
