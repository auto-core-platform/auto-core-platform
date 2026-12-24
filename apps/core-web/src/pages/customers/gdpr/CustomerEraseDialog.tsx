import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCustomerErasureStatus, type CustomerErasureStatus } from '@/api/customer-gdpr'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { getCustomerDisplayName, type CustomerDetailResponse } from '../customer-detail-model'
import { ErasureRequestForm } from './ErasureRequestForm'
import { ErasureStatusSections } from './ErasureStatusSections'
import { StoredTyreSetLinks } from './StoredTyreSetLinks'
import { useCustomerEraseForm } from './use-customer-erase-form'

const REASON_ID = 'customer-erase-reason'

/** Why the customer cannot be erased yet, whatever is typed; same order as the API's refusals. */
function blockedReasonKey(status: CustomerErasureStatus | undefined) {
  // Nothing is erased before the open items were on screen.
  if (!status) return 'erasure.statusReason' as const
  if (status.blockers.blocked) return 'erasure.disabledBlockedReason' as const
  if (status.erasureRequestedAt && !status.erasureResponseCompletedAt) return 'erasure.disabledReplyReason' as const
  return null
}

type EraseFormProps = {
  customer: CustomerDetailResponse
  status: CustomerErasureStatus | undefined
  onRequest: () => void
  onClose: () => void
}

/** The final confirmation: the customer's name, and the reservations when the API asks for them. */
function EraseConfirmation({ form, name }: { form: ReturnType<typeof useCustomerEraseForm>; name: string }) {
  const { t } = useTranslation('customers')
  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor='customer-erase-name' className={REQUIRED_LABEL_CLASS}>{t('gdpr.dialog.nameLabel', { name })}</Label>
        <Input
          id='customer-erase-name'
          className='min-h-11'
          autoComplete='off'
          aria-required='true'
          value={form.typed}
          onChange={(event) => form.setTyped(event.target.value)}
        />
      </div>
      {form.reservationsOpen ? (
        <Label className='flex min-h-11 items-center gap-2'>
          <Checkbox
            checked={form.cancelReservations}
            onCheckedChange={(checked) => form.setCancelReservations(checked === true)}
          />
          {t('gdpr.dialog.cancelReservations')}
        </Label>
      ) : null}
    </>
  )
}

type EraseFormFooterProps = {
  status: CustomerErasureStatus | undefined
  reason: string | null
  pending: boolean
  onRequest: () => void
}

/** Cancel, plus what is still possible: recording a request, and the erasure with the reason it is locked. */
function EraseFormFooter({ status, reason, pending, onRequest }: EraseFormFooterProps) {
  const { t } = useTranslation('customers')
  const erased = status?.erased === true
  const canRequest = status !== undefined && !erased && !status.erasureRequestedAt
  return (
    <DialogFooter className='gap-2 sm:flex-wrap sm:space-x-0'>
      <DialogClose asChild>
        <Button type='button' variant='outline' className='min-h-11'>{t('gdpr.dialog.cancel')}</Button>
      </DialogClose>
      {canRequest ? (
        <Button
          type='button'
          variant='secondary'
          className='min-h-11'
          data-testid='gdpr-erasure-request-btn'
          data-action-id={ENTITY_ACTION_IDS.customerGdprRequestErasure}
          onClick={onRequest}
        >
          {t('erasure.requestButton')}
        </Button>
      ) : null}
      {erased ? null : (
        <div className='flex flex-col items-stretch gap-1'>
          <Button
            type='submit'
            variant='destructive'
            className='min-h-11'
            disabled={reason !== null || pending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {t('gdpr.erase')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      )}
    </DialogFooter>
  )
}

function EraseForm({ customer, status, onRequest, onClose }: EraseFormProps) {
  const { t } = useTranslation('customers')
  const name = getCustomerDisplayName(customer)
  const form = useCustomerEraseForm(customer.id, name, onClose)
  const blockedKey = blockedReasonKey(status)
  const reason = blockedKey ? t(blockedKey) : form.reason
  const erased = status?.erased === true
  // The list above names the sets once the status was read again.
  const tyreSets = status?.blockers.blocked ? [] : form.tyreSets

  return (
    <form
      className='space-y-4'
      onSubmit={(event) => {
        if (blockedKey) event.preventDefault()
        else void form.submit(event)
      }}
    >
      {blockedKey || erased ? null : <EraseConfirmation form={form} name={name} />}
      {form.error ? <p role='alert' className='text-sm text-destructive'>{form.error}</p> : null}
      {tyreSets.length > 0 ? <StoredTyreSetLinks sets={tyreSets} /> : null}
      <EraseFormFooter status={status} reason={reason} pending={form.pending} onRequest={onRequest} />
    </form>
  )
}

function StatusArea({ customerId, query }: { customerId: string; query: ReturnType<typeof useCustomerErasureStatus> }) {
  const { t } = useTranslation('customers')
  if (query.data) return <ErasureStatusSections customerId={customerId} status={query.data} />
  if (!query.isError) return <p className='text-sm text-muted-foreground'>{t('erasure.loading')}</p>
  return (
    <div className='flex flex-wrap items-center gap-2 text-sm'>
      <p role='alert' className='text-destructive'>{getErrorMessage(query.error, t('erasure.loadFailed'))}</p>
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void query.refetch()}>
        {t('gdpr.dialog.retry')}
      </Button>
    </div>
  )
}

/**
 * The one erasure dialog of a customer: lists everything that blocks (AUT-2819, AUT-4169, AUT-3987), records the
 * request with its reply, and erases only after the customer's name was typed (AUT-2820).
 */
export function CustomerEraseDialog({
  customer,
  startWithRequest = false,
  onClose,
}: {
  customer: CustomerDetailResponse
  startWithRequest?: boolean
  onClose: () => void
}) {
  const { t } = useTranslation('customers')
  const query = useCustomerErasureStatus(customer.id)
  const status = query.data
  const [requesting, setRequesting] = useState(startWithRequest)
  const showRequest = requesting && status !== undefined && !status.erased && !status.erasureRequestedAt

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto' aria-describedby={undefined} data-testid='gdpr-erasure-dialog'>
        <DialogHeader>
          <div className='flex items-center gap-2'>
            <DialogTitle>{t('gdpr.dialog.title')}</DialogTitle>
            <InfoHint label={t('erasure.legalHintLabel')}>{t('erasure.legalHintText')}</InfoHint>
          </div>
        </DialogHeader>
        <StatusArea customerId={customer.id} query={query} />
        {showRequest ? (
          <ErasureRequestForm customerId={customer.id} onClose={() => setRequesting(false)} />
        ) : (
          <EraseForm customer={customer} status={status} onRequest={() => setRequesting(true)} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}
