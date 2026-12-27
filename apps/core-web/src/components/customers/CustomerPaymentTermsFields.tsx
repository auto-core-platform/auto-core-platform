import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  CUSTOMER_PAYMENT_TERMS_MAX_DAYS,
  CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH,
  isValidCreditLimit,
  isValidDiscountPercent,
  validatePaymentTermsDays,
} from './customer-payment-terms'
import { PaymentModeSelect } from './PaymentModeSelect'
import { useCanEditPaymentTerms } from './use-can-edit-payment-terms'

export function CustomerPaymentTermsFields({ control, isEdit }: { control: Control<Partial<Customer>>; isEdit: boolean }) {
  const { t } = useTranslation('customers')
  const canEdit = useCanEditPaymentTerms()
  const mode = useWatch({ control, name: 'payment_mode' })
  if (!canEdit) return null
  return (
    <div className="space-y-4 border-t pt-4">
      <h4 className="font-medium">{t('dialog.paymentTerms.section')}</h4>
      <FormField
        control={control}
        name="payment_mode"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('dialog.paymentTerms.mode.label')}</FormLabel>
            <FormControl>
              <PaymentModeSelect value={field.value} onChange={field.onChange} allowDefault={!isEdit} />
            </FormControl>
          </FormItem>
        )}
      />
      {mode !== 'IMMEDIATE' && <FormField
        control={control}
        name="payment_terms_days"
        rules={{
          validate: (value) => {
            const error = validatePaymentTermsDays(value)
            return error ? t(`dialog.paymentTerms.errors.${error}`, { max: CUSTOMER_PAYMENT_TERMS_MAX_DAYS }) : true
          },
        }}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('dialog.paymentTerms.days')}</FormLabel>
            <FormControl>
              <Input
                type="number"
                inputMode="numeric"
                step="any"
                placeholder={t('dialog.paymentTerms.daysPlaceholder')}
                name={field.name}
                ref={field.ref}
                onBlur={field.onBlur}
                onChange={field.onChange}
                value={field.value ?? ''}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />}
      <FormField
        control={control}
        name="payment_terms_text"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('dialog.paymentTerms.text')}</FormLabel>
            <FormControl>
              <Input {...field} value={field.value ?? ''} maxLength={CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="credit_limit"
        rules={{ validate: (value) => isValidCreditLimit(value) || t('dialog.paymentTerms.errors.amount') }}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('dialog.paymentTerms.creditLimit')}</FormLabel>
            <FormControl>
              <Input
                inputMode="decimal"
                placeholder={t('dialog.paymentTerms.noLimit')}
                name={field.name}
                ref={field.ref}
                onBlur={field.onBlur}
                onChange={field.onChange}
                value={field.value ?? ''}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="parts_discount_percent"
        rules={{ validate: (value) => isValidDiscountPercent(value) || t('dialog.paymentTerms.errors.percent') }}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('dialog.paymentTerms.partsDiscount')}</FormLabel>
            <FormControl>
              <Input
                inputMode="decimal"
                className="max-sm:h-11"
                name={field.name}
                ref={field.ref}
                onBlur={field.onBlur}
                onChange={field.onChange}
                value={field.value ?? ''}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}
