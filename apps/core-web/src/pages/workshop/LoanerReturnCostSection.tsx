import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import { parseEuroToCents } from '@/lib/euro-input'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  canInvoiceSeparately,
  formatAgreedDailyRate,
  loanerCostNeedsReason,
  type LoanerCostBearer,
  type LoanerReturnCostForm,
} from './loaner-return-cost'
import type { LoanerReturnBilling } from './LoanerReturnBillingFields'

type Props = {
  preview: LoanerReturnCostPreview
  fuelIn: string
  form: LoanerReturnCostForm
  /** An order or an own invoice chosen below sends the cost there instead. */
  billing: LoanerReturnBilling
  /** Ready-made server rejection of the amount, shown at the field. */
  amountError?: string
  onChange: (form: LoanerReturnCostForm) => void
}

const BEARERS: LoanerCostBearer[] = ['CUSTOMER', 'GOODWILL', 'WARRANTY']

function BearerField({
  value,
  options,
  onChange,
}: {
  value: LoanerCostBearer
  options: LoanerCostBearer[]
  onChange: (bearer: LoanerCostBearer) => void
}) {
  const { t } = useTranslation('workshop')
  // A single choice is plain text: a select with one option would show "Kunde" twice.
  if (options.length <= 1) {
    return (
      <output id='return-cost-bearer' className='flex min-h-11 items-center text-sm'>
        {t(`loaner.cost.bearers.${value}`)}
      </output>
    )
  }
  return (
    <Select value={value} onValueChange={(next) => onChange(next as LoanerCostBearer)}>
      <SelectTrigger id='return-cost-bearer' className='h-11'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((bearer) => (
          <SelectItem key={bearer} value={bearer}>
            {t(`loaner.cost.bearers.${bearer}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Says so when the cost would stay open: no billable order and nothing chosen instead. */
function CostDestinationHint({ preview, form, billing }: Pick<Props, 'preview' | 'form' | 'billing'>) {
  const { t } = useTranslation('workshop')
  if (billing.orderId || (billing.ownInvoice && canInvoiceSeparately(form, billing.orderId))) return null
  if (!preview.workshopOrderId) return <p className='text-xs text-muted-foreground'>{t('loaner.cost.noOrder')}</p>
  if (!preview.orderInvoiced) return null
  return <p className='text-xs text-destructive'>{t('loaner.cost.orderInvoiced')}</p>
}

export function LoanerReturnCostSection({ preview, fuelIn, form, billing, amountError, onChange }: Props) {
  const { t } = useTranslation('workshop')
  const fuelInValue = Number(fuelIn)
  const showFuel = fuelIn.trim() !== '' && Number.isFinite(fuelInValue) && preview.fuelOut != null
  const needsReason = loanerCostNeedsReason(form, preview)
  const bearerOptions = BEARERS.filter((bearer) => bearer === 'CUSTOMER' || preview.splitInvoicingEnabled)
  const amountInvalid = (form.amount.trim() !== '' && parseEuroToCents(form.amount) == null) || Boolean(amountError)

  return (
    <section className='space-y-3 rounded-md border border-border p-3' aria-label={t('loaner.cost.title')}>
      <h3 className='text-sm font-semibold'>{t('loaner.cost.title')}</h3>
      <dl className='grid grid-cols-2 gap-x-3 gap-y-1 text-sm' data-testid='loaner-cost-breakdown'>
        <dt className='text-muted-foreground'>{t('loaner.cost.dailyRate')}</dt>
        <dd className='text-right tabular-nums'>
          {formatAgreedDailyRate(preview.dailyRateCents, { none: t('loaner.cost.noRate'), free: t('loaner.cost.free') })}
        </dd>
        <dt className='text-muted-foreground'>{t('loaner.cost.days')}</dt>
        <dd className='text-right tabular-nums'>
          {t('loaner.cost.daysValue', { actual: preview.actualDays, planned: preview.plannedDays })}
        </dd>
        {preview.lateDays > 0 ? (
          <>
            <dt className='text-muted-foreground'>{t('loaner.cost.late')}</dt>
            <dd className='text-right tabular-nums'>{t('loaner.cost.lateValue', { count: preview.lateDays })}</dd>
          </>
        ) : null}
        {showFuel ? (
          <>
            <dt className='text-muted-foreground'>{t('loaner.cost.fuel')}</dt>
            <dd className='text-right tabular-nums'>
              {t('loaner.cost.fuelValue', { out: preview.fuelOut, in: fuelInValue })}
            </dd>
          </>
        ) : null}
        <dt className='font-medium'>{t('loaner.cost.proposal')}</dt>
        <dd className='text-right font-medium tabular-nums'>{formatCurrency(preview.suggestedCents / 100)}</dd>
      </dl>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='space-y-2'>
          <Label htmlFor='return-cost-bearer'>{t('loaner.cost.bearer')}</Label>
          <BearerField value={form.bearer} options={bearerOptions} onChange={(bearer) => onChange({ ...form, bearer })} />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='return-cost-amount'>{t('loaner.cost.amount')}</Label>
          <Input
            id='return-cost-amount'
            inputMode='decimal'
            className='h-11'
            value={form.amount}
            aria-invalid={amountInvalid}
            aria-describedby={amountInvalid ? 'return-cost-amount-error' : undefined}
            onChange={(event) => onChange({ ...form, amount: event.target.value })}
          />
          {amountInvalid ? (
            <p id='return-cost-amount-error' role='alert' className='text-sm text-destructive'>
              {amountError ?? t('loaner.toast.cost.amountInvalid')}
            </p>
          ) : null}
        </div>
      </div>
      {needsReason ? (
        <div className='space-y-2'>
          <Label htmlFor='return-cost-reason'>{t('loaner.cost.reason')}</Label>
          <Input
            id='return-cost-reason'
            className='h-11'
            value={form.reason}
            onChange={(event) => onChange({ ...form, reason: event.target.value })}
          />
        </div>
      ) : null}
      <CostDestinationHint preview={preview} form={form} billing={billing} />
    </section>
  )
}
