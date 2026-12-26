import { useTranslation } from 'react-i18next'

import type { CustomerPaymentMode } from '@/api/types'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const COMPANY_DEFAULT = 'DEFAULT'

/**
 * AUT-4520: "sofort" or "auf Rechnung". `value` null on a new customer means the company setting applies; pass
 * `allowDefault` there.
 */
export function PaymentModeSelect({
  id,
  value,
  onChange,
  allowDefault = false,
  disabled,
  ...labelling
}: {
  id?: string
  value: CustomerPaymentMode | null | undefined
  onChange: (value: CustomerPaymentMode | null) => void
  allowDefault?: boolean
  disabled?: boolean
  'aria-describedby'?: string
}) {
  const { t } = useTranslation('customers')
  const shown = value ?? (allowDefault ? COMPANY_DEFAULT : 'ON_ACCOUNT')
  return (
    <Select
      value={shown}
      disabled={disabled}
      onValueChange={(next) => onChange(next === COMPANY_DEFAULT ? null : (next as CustomerPaymentMode))}
    >
      <SelectTrigger id={id} {...labelling}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {allowDefault && <SelectItem value={COMPANY_DEFAULT}>{t('dialog.paymentTerms.mode.default')}</SelectItem>}
        <SelectItem value="IMMEDIATE">{t('dialog.paymentTerms.mode.IMMEDIATE')}</SelectItem>
        <SelectItem value="ON_ACCOUNT">{t('dialog.paymentTerms.mode.ON_ACCOUNT')}</SelectItem>
      </SelectContent>
    </Select>
  )
}
