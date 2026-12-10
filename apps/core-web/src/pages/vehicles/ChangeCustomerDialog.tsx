import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatIsoDateOnly } from '@/lib/format'
import { getCustomerName, type ActiveOrderRow } from './vehicle-detail-model'

type ChangeCustomerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  selected: Customer | null
  onSelect: (customer: Customer | null) => void
  onSave: () => Promise<void>
  validFrom: string
  onValidFromChange: (value: string) => void
  dateError: string | null
  /** Start of the current owner; the hand-over day lies after it. */
  minDate: string | null
  maxDate: string
  currentOwner: string | null
  pending: boolean
  /** Open orders of the current holder; shown as a notice when the holder would change. */
  openOrders?: ActiveOrderRow[]
  currentHolderName?: string
}

function HandOverSummary({
  currentOwner,
  next,
  validFrom,
}: {
  currentOwner: string | null
  next: Customer | null
  validFrom: string
}) {
  const { t } = useTranslation('vehicles')
  if (!validFrom) return null
  const date = formatIsoDateOnly(validFrom)
  const nextName = next ? getCustomerName(next) : t('detail.changeCustomerDialog.noOwner')
  const text = currentOwner
    ? t('detail.changeCustomerDialog.summary', { from: currentOwner, to: nextName, date })
    : t('detail.changeCustomerDialog.summaryNoPrevious', { to: nextName, date })
  return (
    <p data-testid='owner-handover-summary' className='rounded-md bg-muted px-3 py-2 text-sm'>
      {text}
    </p>
  )
}

export function ChangeCustomerDialog({
  open,
  onOpenChange,
  selected,
  onSelect,
  onSave,
  validFrom,
  onValidFromChange,
  dateError,
  minDate,
  maxDate,
  currentOwner,
  pending,
  openOrders = [],
  currentHolderName = '',
}: ChangeCustomerDialogProps) {
  const { t } = useTranslation('vehicles')
  const showOpenOrders = openOrders.length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('detail.changeCustomerDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <CustomerSearch value={selected} onChange={(customerValue) => onSelect(customerValue)} />
          <div className='space-y-2'>
            <Label htmlFor='owner-valid-from'>{t('detail.changeCustomerDialog.validFrom')}</Label>
            <Input
              id='owner-valid-from'
              type='date'
              className='min-h-11'
              value={validFrom}
              max={maxDate}
              min={minDate ?? undefined}
              aria-invalid={dateError ? true : undefined}
              aria-describedby={dateError ? 'owner-valid-from-error' : undefined}
              onChange={(event) => onValidFromChange(event.target.value)}
            />
            {dateError ? (
              <p id='owner-valid-from-error' role='alert' className='text-sm text-destructive'>
                {dateError}
              </p>
            ) : null}
          </div>
          <HandOverSummary currentOwner={currentOwner} next={selected} validFrom={validFrom} />
          {showOpenOrders && (
            <div role='status' className='rounded-md border border-border bg-muted p-3 text-sm'>
              <p className='font-medium'>
                {t('detail.changeCustomerDialog.openOrders', { count: openOrders.length, name: currentHolderName })}
              </p>
              <ul className='mt-1'>
                {openOrders.map((order) => (
                  <li key={`${order.type}-${order.id}`}>
                    <Link
                      className='inline-flex min-h-11 items-center underline'
                      to={order.type === 'Service' ? `/workshop/orders/${order.id}` : `/sales-orders/${order.id}`}
                    >
                      {order.number}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter className='flex-row flex-wrap justify-end gap-2'>
            <Button variant='outline' className='min-h-11' onClick={() => onSelect(null)} disabled={!selected}>
              {t('detail.changeCustomerDialog.unassign')}
            </Button>
            <Button variant='outline' className='min-h-11' onClick={() => onOpenChange(false)}>
              {t('detail.changeCustomerDialog.cancel')}
            </Button>
            <Button className='min-h-11' onClick={() => void onSave()} disabled={pending}>
              {t('detail.changeCustomerDialog.save')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
