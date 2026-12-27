import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreditPayoutOptions, type CreditPayoutOptions, type PayoutWay } from '@/api/useCreditMovements'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { SelectField, TextField } from './cash-book/cash-dialog'

export type PayoutWayValues = {
  way: PayoutWay | ''
  registerId: string
  receiptNumber: string
  receiptDate: string
  reason: string
}

export type PayoutWayBlocker = 'way' | 'register' | 'receipt' | 'otherWay'

const EMPTY: PayoutWayValues = { way: '', registerId: '', receiptNumber: '', receiptDate: '', reason: '' }

function byRegister(way: PayoutWayValues['way']): boolean {
  return way === 'CASH' || way === 'CARD'
}

/** Another way than the customer paid needs a reason; the server checks the same. */
function otherWay(values: PayoutWayValues, options: CreditPayoutOptions | undefined): boolean {
  const paidBy = options?.paidBy ?? []
  return values.way !== '' && paidBy.length > 0 && !paidBy.includes(values.way)
}

function registerBlocker(
  values: PayoutWayValues,
  options: CreditPayoutOptions | undefined,
  today: string,
): PayoutWayBlocker | null {
  if (!byRegister(values.way)) return null
  if (options?.register === 'ACP_REGISTER') return values.registerId || options.registers.length === 1 ? null : 'register'
  const complete = values.receiptNumber.trim() && values.receiptDate && values.receiptDate <= today
  return complete ? null : 'receipt'
}

export function payoutWayBlocker(
  values: PayoutWayValues,
  options: CreditPayoutOptions | undefined,
  today: string,
): PayoutWayBlocker | null {
  if (!values.way) return 'way'
  const register = registerBlocker(values, options, today)
  if (register) return register
  return otherWay(values, options) && !values.reason.trim() ? 'otherWay' : null
}

/** The request fields of the chosen way; only what belongs to it is sent. */
export function payoutWayInput(values: PayoutWayValues, options: CreditPayoutOptions | undefined) {
  const reason = values.reason.trim() ? { reason: values.reason.trim() } : {}
  const way = values.way as PayoutWay
  if (!byRegister(values.way)) return { payoutWay: way, ...reason }
  if (options?.register === 'ACP_REGISTER') {
    return { payoutWay: way, registerId: values.registerId || options.registers[0]?.id, ...reason }
  }
  return { payoutWay: way, receiptNumber: values.receiptNumber.trim(), receiptDate: values.receiptDate, ...reason }
}

/** AUT-4490: bank transfer or register, for every country. */
export function usePayoutWay(invoiceId: string, open: boolean) {
  const options = useCreditPayoutOptions(invoiceId, open)
  const [values, setValues] = useState<PayoutWayValues>(EMPTY)
  return {
    options: options.data,
    values,
    update: (patch: Partial<PayoutWayValues>) => setValues((current) => ({ ...current, ...patch })),
    reset: () => setValues(EMPTY),
  }
}

function ReceiptFields({
  values,
  update,
  today,
}: {
  values: PayoutWayValues
  update: (patch: Partial<PayoutWayValues>) => void
  today: string
}) {
  const { t } = useTranslation('finance')
  const ids = { number: useId(), date: useId() }
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={ids.number} className={REQUIRED_LABEL_CLASS}>
          {t('settlement.credit.receiptNumber')}
        </Label>
        <Input
          id={ids.number}
          className="min-h-11"
          maxLength={60}
          aria-required
          value={values.receiptNumber}
          onChange={(event) => update({ receiptNumber: event.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={ids.date} className={REQUIRED_LABEL_CLASS}>
          {t('settlement.credit.receiptDate')}
        </Label>
        <DateField id={ids.date} required value={values.receiptDate} maxDate={today} onChange={(receiptDate) => update({ receiptDate })} />
      </div>
    </>
  )
}

export function PayoutWayFields({
  form,
  today,
}: {
  form: ReturnType<typeof usePayoutWay>
  today: string
}) {
  const { t } = useTranslation('finance')
  const { options, values, update } = form
  const ways: PayoutWay[] = options && options.register !== 'NOT_AVAILABLE' ? ['BANK_TRANSFER', 'CASH', 'CARD'] : ['BANK_TRANSFER']
  return (
    <>
      <SelectField
        label={t('settlement.credit.way')}
        value={values.way}
        options={[{ value: '', label: '–' }, ...ways.map((way) => ({ value: way, label: t(`settlement.credit.ways.${way}`) }))]}
        onChange={(way) => update({ way: way as PayoutWayValues['way'] })}
      />
      {options?.paidBy.length ? (
        <p className="text-sm text-muted-foreground">
          {t('settlement.credit.paidBy', { ways: options.paidBy.map((way) => t(`settlement.credit.ways.${way}`)).join(', ') })}
        </p>
      ) : null}
      {byRegister(values.way) && options?.register === 'ACP_REGISTER' && options.registers.length > 1 ? (
        <SelectField
          label={t('register.register')}
          value={values.registerId}
          options={[{ value: '', label: '–' }, ...options.registers.map((item) => ({ value: item.id, label: item.name }))]}
          onChange={(registerId) => update({ registerId })}
        />
      ) : null}
      {byRegister(values.way) && options?.register === 'OWN_REGISTER' ? (
        <ReceiptFields values={values} update={update} today={today} />
      ) : null}
      {otherWay(values, options) ? (
        <TextField label={t('settlement.credit.otherWayReason')} value={values.reason} onChange={(reason) => update({ reason })} />
      ) : null}
    </>
  )
}
