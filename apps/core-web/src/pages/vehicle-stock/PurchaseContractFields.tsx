import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import type { PurchaseContractForm } from './purchase-contract-form'


function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

function FreeText({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string
  hint: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <div className="space-y-1 text-sm">
      <label htmlFor={id} className="text-muted-foreground">{label}</label>
      <Textarea id={id} rows={2} maxLength={2000} disabled={disabled} value={value} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

/** The declarations of the seller that the purchase contract prints (AUT-4509). */
export function PurchaseContractFields({
  form,
  disabled,
  onChange,
}: {
  form: PurchaseContractForm
  disabled: boolean
  onChange: (patch: Partial<PurchaseContractForm>) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label={`${t('purchaseContract.paymentWay')} *`}>
        <select
          className={cn(mobileNativeSelectClass, 'min-h-11 disabled:opacity-50')}
          disabled={disabled}
          aria-required="true"
          value={form.payment_way}
          onChange={(event) => onChange({ payment_way: event.target.value as PurchaseContractForm['payment_way'] })}
        >
          <option value="">{t('purchaseContract.choose')}</option>
          <option value="BANK_TRANSFER">{t('purchaseContract.BANK_TRANSFER')}</option>
          <option value="CASH">{t('purchaseContract.CASH')}</option>
        </select>
      </Field>
      <Field label={`${t('purchaseContract.loan')} *`}>
        <select
          className={cn(mobileNativeSelectClass, 'min-h-11 disabled:opacity-50')}
          disabled={disabled}
          aria-required="true"
          value={form.loan}
          onChange={(event) => onChange({ loan: event.target.value as PurchaseContractForm['loan'] })}
        >
          <option value="">{t('purchaseContract.choose')}</option>
          <option value="no">{t('purchaseContract.loanNo')}</option>
          <option value="yes">{t('purchaseContract.loanYes')}</option>
        </select>
      </Field>
      {form.loan === 'yes' ? (
        <>
          <Field label={`${t('purchaseContract.loanBank')} *`}>
            <Input className="min-h-11" maxLength={100} disabled={disabled} aria-required="true" value={form.loan_bank} onChange={(event) => onChange({ loan_bank: event.target.value })} />
          </Field>
          <Field label={`${t('purchaseContract.loanAmount')} *`}>
            <NumberField kind="amount" className="min-h-11" disabled={disabled} aria-required="true" value={form.loan_amount} onValueChange={(loan_amount) => onChange({ loan_amount })} />
          </Field>
        </>
      ) : null}
      <FreeText label={t('purchaseContract.accidents')} hint={t('purchaseContract.emptyMeansNone')} value={form.known_accidents} disabled={disabled} onChange={(known_accidents) => onChange({ known_accidents })} />
      <FreeText label={t('purchaseContract.defects')} hint={t('purchaseContract.emptyMeansNone')} value={form.known_defects} disabled={disabled} onChange={(known_defects) => onChange({ known_defects })} />
      <Field label={`${t('purchaseContract.keyCount')} *`}>
        <NumberField kind="integer" className="min-h-11" disabled={disabled} aria-required="true" value={form.key_count} onValueChange={(key_count) => onChange({ key_count })} />
      </Field>
      <Field label={t('purchaseContract.documents')}>
        <Input className="min-h-11" maxLength={500} disabled={disabled} value={form.handed_over_documents} onChange={(event) => onChange({ handed_over_documents: event.target.value })} />
      </Field>
    </div>
  )
}
