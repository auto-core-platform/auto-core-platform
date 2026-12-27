import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { viennaToday } from '@/lib/remaining-days'
import type { SalesOrderForm } from './sales-order-form'

/** "Valid until" of a new quote. */
export function SalesQuoteValidityField({ form, error }: { form: UseFormReturn<SalesOrderForm>; error: string | null }) {
  const { t } = useTranslation('sales')
  return (
    <FormField
      control={form.control}
      name="quote_valid_until"
      render={({ field }) => (
        <FormItem className="mt-4 max-w-56">
          <FormLabel>
            {t('orders.quote.validUntil')} <span className="text-destructive" aria-hidden="true">*</span>
          </FormLabel>
          <FormControl>
            <Input
              {...field}
              value={field.value ?? ''}
              type="date"
              min={viennaToday()}
              className="max-sm:min-h-11"
              aria-required="true"
              aria-invalid={Boolean(error)}
            />
          </FormControl>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </FormItem>
      )}
    />
  )
}
