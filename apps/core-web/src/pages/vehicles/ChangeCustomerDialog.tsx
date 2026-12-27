import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { QuickCreateCustomer } from '@/components/sales/QuickCreateCustomer'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { formatIsoDateOnly } from '@/lib/format'
import { getCustomerName, type ActiveOrderRow } from './vehicle-detail-model'
import { guardDateSave } from '@/components/ui/date-guard'
import type { VehiclePartyResponse } from '@/api/vehicles'
import { HandOverParties } from './HandOverParties'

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
  /** The holder assigned today is replaced by this change. */
  replacesToday?: boolean
  currentOwner: string | null
  pending: boolean
  /** The picked holder equals the current one: no preview, saving is blocked. */
  unchanged: boolean
  /** What a change of holder affects. */
  holderChange?: HolderChangeImpact
}

export type HolderChangeImpact = {
  /** Payer, leasing company and driver that end with this change. */
  ending: VehiclePartyResponse[]
  keepIds: string[]
  onKeepChange: (keepIds: string[]) => void
  /** Open orders of the current holder, who is named in the notice. */
  openOrders: ActiveOrderRow[]
  holderName: string
}

const SAVE_REASON_ID = 'change-customer-save-reason'

function HandOverSummary({
  currentOwner,
  next,
  validFrom,
  unchanged,
  replacesToday,
}: {
  currentOwner: string | null
  next: Customer | null
  validFrom: string
  unchanged: boolean
  replacesToday: boolean
}) {
  const { t } = useTranslation('vehicles')
  if (!validFrom || unchanged || replacesToday) return null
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

function ValidFromField({
  value,
  onChange,
  error,
  min,
  max,
}: {
  value: string
  onChange: (value: string) => void
  error: string | null
  min: string | null
  max: string
}) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='space-y-2'>
      <Label htmlFor='owner-valid-from'>{t('detail.changeCustomerDialog.validFrom')}</Label>
      <DateField
        id='owner-valid-from'
        className='min-h-11'
        value={value}
        maxDate={max}
        minDate={min ?? undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'owner-valid-from-error' : undefined}
        onChange={onChange}
      />
      {error ? (
        <p id='owner-valid-from-error' role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      ) : null}
    </div>
  )
}

function ReplacesTodayNotice({ show }: { show: boolean }) {
  const { t } = useTranslation('vehicles')
  if (!show) return null
  return <p role='status' className='text-sm text-muted-foreground'>{t('detail.changeCustomerDialog.replacesToday')}</p>
}

function OpenOrdersNotice({ orders, holderName }: { orders: ActiveOrderRow[]; holderName: string }) {
  const { t } = useTranslation('vehicles')
  if (orders.length === 0) return null
  return (
    <div role='status' className='rounded-md border border-border bg-muted p-3 text-sm'>
      <p className='font-medium'>{t('detail.changeCustomerDialog.openOrders', { count: orders.length, name: holderName })}</p>
      <ul className='mt-1'>
        {orders.map((order) => (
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
  )
}

function HolderChangeNotices({ impact }: { impact: HolderChangeImpact | undefined }) {
  if (!impact) return null
  return (
    <>
      <HandOverParties parties={impact.ending} keepIds={impact.keepIds} onKeepChange={impact.onKeepChange} />
      <OpenOrdersNotice orders={impact.openOrders} holderName={impact.holderName} />
    </>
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
  replacesToday = false,
  currentOwner,
  pending,
  unchanged,
  holderChange,
}: ChangeCustomerDialogProps) {
  const { t } = useTranslation('vehicles')
  const saveReason = unchanged ? t('detail.changeCustomerDialog.sameOwner') : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-md'>
        <DialogHeader>
          <DialogTitle id='change-customer-title'>{t('detail.changeCustomerDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          <CustomerSearch value={selected} onChange={(customerValue) => onSelect(customerValue)} labelledBy='change-customer-title' initialFocus quickCreate={QuickCreateCustomer} />
          <ValidFromField value={validFrom} onChange={onValidFromChange} error={dateError} min={minDate} max={maxDate} />
          <HandOverSummary currentOwner={currentOwner} next={selected} validFrom={validFrom} unchanged={unchanged} replacesToday={replacesToday} />
          <ReplacesTodayNotice show={replacesToday} />
          <HolderChangeNotices impact={holderChange} />
          <DialogFooter className='flex-row flex-wrap justify-end gap-2'>
            <Button variant='outline' className='min-h-11' onClick={() => onSelect(null)} disabled={!selected}>
              {t('detail.changeCustomerDialog.unassign')}
            </Button>
            <Button variant='outline' className='min-h-11' onClick={() => onOpenChange(false)}>
              {t('detail.changeCustomerDialog.cancel')}
            </Button>
            <Button
              className='min-h-11'
              onClick={guardDateSave(onSave)}
              disabled={pending || unchanged}
              aria-describedby={disabledReasonDescribedBy(SAVE_REASON_ID, saveReason)}
            >
              {t('detail.changeCustomerDialog.save')}
            </Button>
          </DialogFooter>
          <DisabledReason id={SAVE_REASON_ID} reason={saveReason} className='text-right' />
        </div>
      </DialogContent>
    </Dialog>
  )
}
