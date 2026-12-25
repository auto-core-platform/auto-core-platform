import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'

export const E_INVOICE_PROFILES = ['ZUGFERD_EN16931', 'XRECHNUNG_CII_3_0'] as const
export const E_INVOICE_SCHEMES = ['EM', '0204', '0088', '0060', '9930', '9914'] as const
export const E_INVOICE_PAYMENT_MEANS = ['58', '30', '10'] as const

export function TextField({ id, label, value, onChange, placeholder, maxLength = 100 }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength?: number
}) {
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="min-h-11"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

export function SelectField({ id, label, value, onChange, options, emptyLabel, required }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  options: readonly { value: string; label: string }[]
  emptyLabel: string
  required?: boolean
}) {
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{label}</Label>
      <select
        id={id}
        className={cn(mobileNativeSelectClass, 'min-h-11')}
        aria-required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{emptyLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </div>
  )
}

export function useEInvoiceOptions() {
  const { t } = useTranslation('common')
  return {
    profiles: E_INVOICE_PROFILES.map((value) => ({ value, label: t(`eInvoice.profiles.${value}`) })),
    schemes: E_INVOICE_SCHEMES.map((value) => ({ value, label: t(`eInvoice.schemes.${value}`) })),
    paymentMeans: E_INVOICE_PAYMENT_MEANS.map((value) => ({ value, label: t(`eInvoice.paymentMeans.${value}`) })),
  }
}

/** The electronic address with its scheme: one without the other is rejected. */
export function AddressFields({ idPrefix, address, scheme, onAddress, onScheme, placeholder }: {
  idPrefix: string
  address: string
  scheme: string
  onAddress: (value: string) => void
  onScheme: (value: string) => void
  placeholder?: string
}) {
  const { t } = useTranslation('common')
  const { schemes } = useEInvoiceOptions()
  return (
    <>
      <TextField
        id={`${idPrefix}-address`}
        label={t('eInvoice.fields.electronic_address')}
        value={address}
        maxLength={254}
        placeholder={placeholder}
        onChange={onAddress}
      />
      <SelectField
        id={`${idPrefix}-scheme`}
        label={t('eInvoice.fields.electronic_address_scheme')}
        value={scheme}
        options={schemes}
        emptyLabel={t('eInvoice.none')}
        onChange={onScheme}
      />
    </>
  )
}
