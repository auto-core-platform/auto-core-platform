import { useTranslation } from 'react-i18next'
import type { PurchaseBillFormErrorKey } from '../hooks/usePurchaseBillForm'

export function FieldError({ id, messageKey }: { id: string; messageKey?: PurchaseBillFormErrorKey }) {
  const { t } = useTranslation('finance')
  if (!messageKey) return null
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {t(messageKey)}
    </p>
  )
}
