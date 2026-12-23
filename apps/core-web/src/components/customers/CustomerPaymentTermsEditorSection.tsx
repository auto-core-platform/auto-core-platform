import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { ValueOrDash } from '@/components/ui/empty-value'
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

function PaymentTermsText({ days, text }: { days?: number | null; text?: string | null }) {
  const { t } = useTranslation('customers')
  return (
    <div className="pt-2 border-t space-y-2" data-testid="customer-payment-terms-readonly">
      <span className="text-sm font-medium">{t('dialog.paymentTerms.section')}</span>
      <dl className="space-y-1 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.days')}</dt>
          <dd>
            <ValueOrDash value={days === null || days === undefined ? null : String(days)} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.text')}</dt>
          <dd className="break-words">
            <ValueOrDash value={text} />
          </dd>
        </div>
      </dl>
    </div>
  )
}

type PaymentTermsProps = {
  customerId: string
  days?: number | null
  text?: string | null
}

/** The customer's own payment terms; plain text for members who may not change the customer (AUT-2826). */
export function CustomerPaymentTermsEditorSection({ readOnly = false, ...terms }: PaymentTermsProps & { readOnly?: boolean }) {
  return readOnly ? <PaymentTermsText days={terms.days} text={terms.text} /> : <PaymentTermsEditor {...terms} />
}

/** Detail-page editor for the customer's own payment terms; empty fields mean the legal-entity default applies. */
function PaymentTermsEditor({ customerId, days, text }: PaymentTermsProps) {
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
          placeholder={t('dialog.paymentTerms.daysPlaceholder')}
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
