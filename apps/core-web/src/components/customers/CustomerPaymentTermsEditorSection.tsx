import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import {
  CUSTOMER_PAYMENT_TERMS_MAX_DAYS,
  CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH,
  toPaymentTermsDays,
  toPaymentTermsText,
  validatePaymentTermsDays,
} from './customer-payment-terms'

/** Detail-page editor for the customer's own payment terms; empty fields mean the legal-entity default applies. */
export function CustomerPaymentTermsEditorSection({
  customerId,
  days,
  text,
}: {
  customerId: string
  days?: number | null
  text?: string | null
}) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()
  const [daysValue, setDaysValue] = useState(days === null || days === undefined ? '' : String(days))
  const [textValue, setTextValue] = useState(text ?? '')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDaysValue(days === null || days === undefined ? '' : String(days))
    setTextValue(text ?? '')
  }, [days, text])

  const handleSave = async () => {
    const invalid = validatePaymentTermsDays(daysValue)
    if (invalid) {
      setError(t(`dialog.paymentTerms.errors.${invalid}`, { max: CUSTOMER_PAYMENT_TERMS_MAX_DAYS }))
      return
    }
    setError(null)
    try {
      await updateCustomer.mutateAsync({
        id: customerId,
        data: {
          payment_terms_days: toPaymentTermsDays(daysValue, true),
          payment_terms_text: toPaymentTermsText(textValue, true),
        },
      })
      toast.success(t('detail.updated'))
    } catch (err) {
      toast.error(getErrorMessage(err, t('detail.updateFailed')))
    }
  }

  return (
    <div className="pt-2 border-t space-y-2">
      <span className="text-sm font-medium">{t('dialog.paymentTerms.section')}</span>
      <div className="space-y-1">
        <Label htmlFor="customer-payment-terms-days" className="text-xs text-muted-foreground">
          {t('dialog.paymentTerms.days')}
        </Label>
        <Input
          id="customer-payment-terms-days"
          type="number"
          inputMode="numeric"
          step="any"
          className="max-sm:h-11"
          value={daysValue}
          onChange={(e) => setDaysValue(e.target.value)}
          aria-invalid={error ? true : undefined}
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="space-y-1">
        <Label htmlFor="customer-payment-terms-text" className="text-xs text-muted-foreground">
          {t('dialog.paymentTerms.text')}
        </Label>
        <Input
          id="customer-payment-terms-text"
          className="max-sm:h-11"
          value={textValue}
          onChange={(e) => setTextValue(e.target.value)}
          maxLength={CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH}
        />
        <p className="text-xs text-muted-foreground">{t('dialog.paymentTerms.daysHint')}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-sm:min-h-11"
        onClick={() => void handleSave()}
        disabled={updateCustomer.isPending}
      >
        {t('dialog.paymentTerms.save')}
      </Button>
    </div>
  )
}
