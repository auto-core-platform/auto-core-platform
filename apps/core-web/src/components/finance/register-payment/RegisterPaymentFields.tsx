import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { RegisterPaymentOptions } from '@/api/register-payments'
import { transferAmountPrefill } from '@/components/finance/transfer-payment-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatCurrency } from '@/lib/format'
import {
  cents,
  type LateEntryValues,
  type PaymentFormValues,
  type PaymentMethodChoice,
  type readPaymentForm,
} from './register-payment-form'

type Update = (patch: Partial<PaymentFormValues>) => void

function InvoiceRows({
  invoices,
  values,
  update,
}: {
  invoices: RegisterPaymentOptions['invoices']
  values: PaymentFormValues
  update: Update
}) {
  const { t } = useTranslation('finance')
  const prefix = useId()

  const toggle = (invoice: RegisterPaymentOptions['invoices'][number], chosen: boolean) => {
    const amounts = { ...values.amounts }
    if (chosen) amounts[invoice.id] = transferAmountPrefill(Number(invoice.outstanding))
    else delete amounts[invoice.id]
    update({ amounts })
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t('register.invoices')}</legend>
      {invoices.map((invoice) => {
        const amount = values.amounts[invoice.id]
        const id = `${prefix}-${invoice.id}`
        return (
          <div key={invoice.id} className="flex flex-wrap items-center gap-2">
            <label htmlFor={id} className="flex min-h-11 flex-1 items-center gap-2 text-sm">
              <Checkbox
                id={id}
                checked={amount !== undefined}
                onCheckedChange={(chosen) => toggle(invoice, chosen === true)}
              />
              {t('register.invoice', { number: invoice.number, amount: formatCurrency(Number(invoice.outstanding)) })}
            </label>
            {amount !== undefined ? (
              <Input
                className="min-h-11 w-28 text-right"
                inputMode="decimal"
                aria-label={t('register.amountFor', { number: invoice.number })}
                value={amount}
                onChange={(event) => update({ amounts: { ...values.amounts, [invoice.id]: event.target.value } })}
                onFocus={(event) => event.currentTarget.select()}
              />
            ) : null}
          </div>
        )
      })}
    </fieldset>
  )
}

function CashFields({
  values,
  update,
  summary,
}: {
  values: PaymentFormValues
  update: Update
  summary: ReturnType<typeof readPaymentForm>
}) {
  const { t } = useTranslation('finance')
  const ids = { part: useId(), given: useId() }
  return (
    <div className="grid grid-cols-2 gap-2">
      {values.method === 'BOTH' ? (
        <div className="space-y-1">
          <Label htmlFor={ids.part} className={REQUIRED_LABEL_CLASS}>{t('register.cashPart')}</Label>
          <Input
            id={ids.part}
            className="min-h-11"
            inputMode="decimal"
            aria-required
            value={values.cashPart}
            onChange={(event) => update({ cashPart: event.target.value })}
          />
        </div>
      ) : null}
      {values.method !== 'CARD' ? (
        <div className="space-y-1">
          <Label htmlFor={ids.given}>{t('register.cashGiven')}</Label>
          <Input
            id={ids.given}
            className="min-h-11"
            inputMode="decimal"
            value={values.cashGiven}
            onChange={(event) => update({ cashGiven: event.target.value })}
          />
        </div>
      ) : null}
      <div className="col-span-2 text-sm tabular-nums">
        <p className="text-lg font-semibold">{t('register.total', { amount: formatCurrency(summary.total / 100) })}</p>
        {values.method === 'BOTH' && summary.card > 0 ? (
          <p>{t('register.cardPart', { amount: formatCurrency(summary.card / 100) })}</p>
        ) : null}
        {summary.change !== null ? (
          <p className="text-lg font-medium">{t('register.change', { amount: formatCurrency(summary.change / 100) })}</p>
        ) : null}
      </div>
    </div>
  )
}

type FieldsProps = {
  values: PaymentFormValues
  update: Update
  summary: ReturnType<typeof readPaymentForm>
}

/** Cash, card or both, with the money handed over and the money laundering reminder. */
export function TenderFields({ values, update, summary }: FieldsProps) {
  const { t } = useTranslation('finance')
  const amlId = useId()

  return (
    <>
      <ToggleGroup
        type="single"
        variant="outline"
        className="justify-start"
        aria-label={t('register.method')}
        value={values.method}
        onValueChange={(method) => {
          if (method) update({ method: method as PaymentMethodChoice })
        }}
      >
        <ToggleGroupItem value="CASH" className="min-h-11 flex-1">{t('register.cash')}</ToggleGroupItem>
        <ToggleGroupItem value="CARD" className="min-h-11 flex-1">{t('register.card')}</ToggleGroupItem>
        <ToggleGroupItem value="BOTH" className="min-h-11 flex-1">{t('register.both')}</ToggleGroupItem>
      </ToggleGroup>
      <CashFields values={values} update={update} summary={summary} />
      {summary.aml ? (
        <div className="space-y-1 rounded-md border border-warning p-3 text-sm">
          <div className="flex items-center gap-1">
            <p className="font-medium text-warning">{t('register.amlWarning')}</p>
            <InfoHint label={t('register.amlWarning')}>{t('register.amlHint')}</InfoHint>
          </div>
          <label htmlFor={amlId} className="flex min-h-11 items-center gap-2">
            <Checkbox
              id={amlId}
              checked={values.amlConfirmed}
              onCheckedChange={(value) => update({ amlConfirmed: value === true })}
            />
            {t('register.amlConfirm')}
          </label>
        </div>
      ) : null}
    </>
  )
}

export function RegisterPaymentFields({
  invoices,
  ...tender
}: FieldsProps & { invoices: RegisterPaymentOptions['invoices'] }) {
  const { t } = useTranslation('finance')
  const stillOpen = invoices.reduce((sum, invoice) => sum + cents(invoice.outstanding), 0) - tender.summary.total

  return (
    <div className="space-y-3">
      <InvoiceRows invoices={invoices} values={tender.values} update={tender.update} />
      {stillOpen > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('register.stillOpen', { amount: formatCurrency(stillOpen / 100) })}
        </p>
      ) : null}
      <TenderFields {...tender} />
    </div>
  )
}

/** "Nacherfassung": a paper receipt written while ACP was down. */
export function LateEntryFields({
  values,
  onChange,
}: {
  values: LateEntryValues | null
  onChange: (values: LateEntryValues | null) => void
}) {
  const { t } = useTranslation('finance')
  const prefix = useId()
  const fields = [
    ['paperNumber', 'register.paperNumber', 'text'],
    ['paperTime', 'register.paperTime', 'datetime-local'],
    ['outageStart', 'register.outageStart', 'datetime-local'],
    ['outageEnd', 'register.outageEnd', 'datetime-local'],
    ['reason', 'register.lateReason', 'text'],
  ] as const

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="link"
        className="min-h-11 px-0"
        data-action-exempt="ui-state"
        aria-expanded={values !== null}
        onClick={() =>
          onChange(values ? null : { paperNumber: '', paperTime: '', outageStart: '', outageEnd: '', reason: '' })
        }
      >
        {t('register.late')}
      </Button>
      {values
        ? fields.map(([field, label, type]) => (
            <div key={field} className="space-y-1">
              <Label htmlFor={`${prefix}-${field}`} className={REQUIRED_LABEL_CLASS}>{t(label)}</Label>
              <Input
                id={`${prefix}-${field}`}
                type={type}
                className="min-h-11"
                aria-required
                maxLength={field === 'reason' ? 200 : 60}
                value={values[field]}
                onChange={(event) => onChange({ ...values, [field]: event.target.value })}
              />
            </div>
          ))
        : null}
    </div>
  )
}
