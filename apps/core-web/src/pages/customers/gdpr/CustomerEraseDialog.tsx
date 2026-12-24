import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { useCustomerReceivablesSummary } from '@/api/receivables'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { canReadReceivables } from '@/lib/receivables-access'
import { getActiveOrders, getCustomerDisplayName, type CustomerDetailResponse } from '../customer-detail-model'
import { EraseOpenItems } from './EraseOpenItems'
import { useCustomerEraseForm } from './use-customer-erase-form'

const REASON_ID = 'customer-erase-reason'

/** Shows what is still open and erases only after the customer's name was typed. */
export function CustomerEraseDialog({ customer, onClose }: { customer: CustomerDetailResponse; onClose: () => void }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const summary = useCustomerReceivablesSummary(customer.id, canReadReceivables(access))
  const name = getCustomerDisplayName(customer)
  const form = useCustomerEraseForm(customer.id, name, onClose)
  // Nothing is erased before the open invoices were on screen.
  const reason = summary.data ? form.reason : t('gdpr.dialog.invoicesReason')

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto' aria-describedby={undefined}>
        <form onSubmit={(event) => void form.submit(event)} className='space-y-4'>
          <DialogHeader>
            <DialogTitle>{t('gdpr.dialog.title')}</DialogTitle>
          </DialogHeader>
          <EraseOpenItems summary={summary} orders={getActiveOrders(customer)} />
          <div className='space-y-2'>
            <Label htmlFor='customer-erase-name' className={REQUIRED_LABEL_CLASS}>
              {t('gdpr.dialog.nameLabel', { name })}
            </Label>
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
          {form.error ? <p role='alert' className='text-sm text-destructive'>{form.error}</p> : null}
          {form.tyreSets.length > 0 ? (
            <ul className='flex max-h-40 flex-wrap gap-x-4 overflow-y-auto text-sm'>
              {form.tyreSets.map((set) => (
                <li key={set.href}>
                  <Link to={set.href} className='inline-flex min-h-11 min-w-11 items-center underline'>
                    {set.number}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <DialogFooter className='gap-2'>
            <DialogClose asChild>
              <Button type='button' variant='outline' className='min-h-11'>{t('gdpr.dialog.cancel')}</Button>
            </DialogClose>
            <div className='flex flex-col items-stretch gap-1'>
              <Button
                type='submit'
                variant='destructive'
                className='min-h-11'
                disabled={reason !== null || form.pending}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              >
                {t('gdpr.erase')}
              </Button>
              <DisabledReason id={REASON_ID} reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
