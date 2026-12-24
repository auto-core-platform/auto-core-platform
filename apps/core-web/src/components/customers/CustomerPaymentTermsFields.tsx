import type { Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  CUSTOMER_PAYMENT_TERMS_MAX_DAYS,
  CUSTOMER_PAYMENT_TERMS_TEXT_MAX_LENGTH,
  validatePaymentTermsDays,
} from './customer-payment-terms'
import { useCanEditPaymentTerms } from './use-can-edit-payment-terms'

export function CustomerPaymentTermsFields({ control }: { control: Control<Partial<Customer>> }) {
  const { t } = useTranslation('customers')
  const canEdit = useCanEditPaymentTerms()
  if (!canEdit) return null
  return (
    <div className="space-y-4 border-t pt-4">
      <h4 className="font-medium">{t('dialog.paymentTerms.section')}</h4>
      <FormField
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
      />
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
    </div>
  )
}
