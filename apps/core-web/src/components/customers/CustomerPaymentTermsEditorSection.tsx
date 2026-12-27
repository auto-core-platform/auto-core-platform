import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateCustomerPaymentTerms } from '@/api/customers'
import type { CustomerPaymentMode } from '@/api/types'
import { Button } from '@/components/ui/button'
import { ValueOrDash } from '@/components/ui/empty-value'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import {
  CUSTOMER_PAYMENT_TERMS_MAX_DAYS,
  CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH,
  isValidCreditLimit,
  isValidDiscountPercent,
  toCreditLimit,
  toDiscountPercent,
  toPaymentTermsDays,
  toPaymentTermsText,
  validatePaymentTermsDays,
} from './customer-payment-terms'
import { toastCustomerSaved } from './customer-values'
import { PaymentModeSelect } from './PaymentModeSelect'
import { useCanEditPaymentTerms } from './use-can-edit-payment-terms'

type PaymentTermsProps = {
  customerId: string
  days?: number | null
  text?: string | null
  mode?: CustomerPaymentMode | null
  creditLimit?: string | null
  partsDiscount?: string | null
}

/** Detail-page payment terms of the customer; empty fields mean the legal-entity default applies. */
export function CustomerPaymentTermsEditorSection(props: PaymentTermsProps) {
  const canEdit = useCanEditPaymentTerms()
  return canEdit ? <PaymentTermsEditor {...props} /> : <PaymentTermsReadOnly {...props} />
}

/** For members without the payment-terms permission (AUT-2827), whatever else they may change on the customer. */
function PaymentTermsReadOnly({ days, text, mode, creditLimit, partsDiscount }: Omit<PaymentTermsProps, 'customerId'>) {
  const { t } = useTranslation('customers')
  return (
    <div className="pt-2 border-t space-y-2" data-testid="customer-payment-terms-readonly">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{t('dialog.paymentTerms.section')}</span>
        <InfoHint label={t('dialog.paymentTerms.readOnlyHintLabel')}>{t('dialog.paymentTerms.readOnlyHint')}</InfoHint>
      </div>
      <dl className="space-y-1 text-sm">
        <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.mode.label')}</dt>
        <dd>{t(`dialog.paymentTerms.mode.${mode ?? 'ON_ACCOUNT'}`)}</dd>
        {mode !== 'IMMEDIATE' && (
          <>
            <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.days')}</dt>
            <dd>{days ?? t('dialog.paymentTerms.daysPlaceholder')}</dd>
          </>
        )}
        <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.creditLimit')}</dt>
        <dd>{creditLimit ? formatCurrency(Number(creditLimit)) : t('dialog.paymentTerms.noLimit')}</dd>
        <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.partsDiscount')}</dt>
        <dd>
          <ValueOrDash value={partsDiscount ? `${Number(partsDiscount)} %` : null} />
        </dd>
        <dt className="text-xs text-muted-foreground">{t('dialog.paymentTerms.text')}</dt>
        <dd className="break-words">
          <ValueOrDash value={text} />
        </dd>
      </dl>
    </div>
  )
}

/** AUT-3381: the parts discount field with its check. */
function usePartsDiscountField(stored: string | null | undefined) {
  const { t } = useTranslation('customers')
  const [value, setValue] = useState(stored ?? '')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setValue(stored ?? ''), [stored])
  const check = () => {
    const valid = isValidDiscountPercent(value)
    setError(valid ? null : t('dialog.paymentTerms.errors.percent'))
    return valid
  }
  return { value, setValue, error, check }
}

/** Field values, checks and save of the editor; the stored values replace them when they change. */
function usePaymentTermsForm({ customerId, days, text, mode, creditLimit, partsDiscount }: PaymentTermsProps) {
  const { t } = useTranslation('customers')
  const updateTerms = useUpdateCustomerPaymentTerms()
  const [daysValue, setDaysValue] = useState(days === null || days === undefined ? '' : String(days))
  const [textValue, setTextValue] = useState(text ?? '')
  const [modeValue, setModeValue] = useState<CustomerPaymentMode>(mode ?? 'ON_ACCOUNT')
  const [limitValue, setLimitValue] = useState(creditLimit ?? '')
  const discount = usePartsDiscountField(partsDiscount)
  const [error, setError] = useState<string | null>(null)
  const [limitError, setLimitError] = useState<string | null>(null)

  useEffect(() => {
    setDaysValue(days === null || days === undefined ? '' : String(days))
    setTextValue(text ?? '')
    setModeValue(mode ?? 'ON_ACCOUNT')
    setLimitValue(creditLimit ?? '')
  }, [days, text, mode, creditLimit])

  const handleSave = async () => {
    const invalid = validatePaymentTermsDays(daysValue)
    // "Sofort" hides the days, so a wrong entry there neither blocks the save nor is sent (AUT-4520).
    if (invalid && modeValue !== 'IMMEDIATE') {
      setError(
        t(`dialog.paymentTerms.errors.${invalid}`, {
          max: CUSTOMER_PAYMENT_TERMS_MAX_DAYS,
        }),
      )
      return
    }
    setError(null)
    if (!isValidCreditLimit(limitValue)) {
      setLimitError(t('dialog.paymentTerms.errors.amount'))
      return
    }
    setLimitError(null)
    if (!discount.check()) return
    try {
      const result = await updateTerms.mutateAsync({
        id: customerId,
        data: {
          payment_terms_days: invalid ? (days ?? null) : toPaymentTermsDays(daysValue, true),
          payment_terms_text: toPaymentTermsText(textValue, true),
          payment_mode: modeValue,
          credit_limit: toCreditLimit(limitValue, true),
          parts_discount_percent: toDiscountPercent(discount.value, true),
        },
        seen: {
          payment_terms_days: days ?? null,
          payment_terms_text: text ?? null,
          payment_mode: mode ?? null,
          credit_limit: creditLimit ?? null,
          parts_discount_percent: partsDiscount ?? null,
        },
      })
      toastCustomerSaved(result, t('detail.updated'), t('conflict.kept'))
    } catch (err) {
      toast.error(getErrorMessage(err, t('detail.updateFailed')))
    }
  }

  return {
    daysValue,
    setDaysValue,
    textValue,
    setTextValue,
    modeValue,
    setModeValue,
    limitValue,
    setLimitValue,
    error,
    limitError,
    discount,
    handleSave,
    isSaving: updateTerms.isPending,
  }
}

function FieldError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}

function PaymentTermsEditor(props: PaymentTermsProps) {
  const { t } = useTranslation('customers')
  const form = usePaymentTermsForm(props)
  const { daysValue, setDaysValue, textValue, setTextValue, modeValue, setModeValue } = form
  const { limitValue, setLimitValue, error, limitError, handleSave, isSaving } = form
  const { discount } = form

  return (
    <div className="pt-2 border-t space-y-2">
      <span className="text-sm font-medium">{t('dialog.paymentTerms.section')}</span>
      <div className="space-y-1">
        <Label htmlFor="customer-payment-mode" className="text-xs text-muted-foreground">
          {t('dialog.paymentTerms.mode.label')}
        </Label>
        <PaymentModeSelect
          id="customer-payment-mode"
          value={modeValue}
          onChange={(next) => setModeValue(next ?? 'ON_ACCOUNT')}
        />
      </div>
      {modeValue !== 'IMMEDIATE' && (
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
          <FieldError message={error} />
        </div>
      )}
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
      <div className="space-y-1">
        <Label htmlFor="customer-credit-limit" className="text-xs text-muted-foreground">
          {t('dialog.paymentTerms.creditLimit')}
        </Label>
        <Input
          id="customer-credit-limit"
          inputMode="decimal"
          className="max-sm:h-11"
          placeholder={t('dialog.paymentTerms.noLimit')}
          value={limitValue}
          onChange={(e) => setLimitValue(e.target.value)}
          aria-invalid={limitError ? true : undefined}
        />
        <FieldError message={limitError} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="customer-parts-discount" className="text-xs text-muted-foreground">
          {t('dialog.paymentTerms.partsDiscount')}
        </Label>
        <Input
          id="customer-parts-discount"
          inputMode="decimal"
          className="max-sm:h-11"
          value={discount.value}
          onChange={(e) => discount.setValue(e.target.value)}
          aria-invalid={discount.error ? true : undefined}
        />
        <FieldError message={discount.error} />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-sm:min-h-11"
        onClick={() => void handleSave()}
        disabled={isSaving}
      >
        {t('dialog.paymentTerms.save')}
      </Button>
    </div>
  )
}
