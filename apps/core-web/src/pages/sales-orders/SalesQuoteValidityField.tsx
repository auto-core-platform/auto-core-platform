import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { DateField } from '@/components/ui/date-field'
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { viennaToday } from '@/lib/remaining-days'
import type { SalesOrderForm } from './sales-order-form'

/** "Valid until" of a new quote. */
export function SalesQuoteValidityField({
  form,
  quote,
}: {
  form: UseFormReturn<SalesOrderForm>
  /** `setUnreadable`: a half-typed date keeps the last full one in the form, so the page has to hold the save. */
  quote: { isQuote: boolean; reason: string | null; setUnreadable: (unreadable: boolean) => void }
}) {
  const { t } = useTranslation('sales')
  if (!quote.isQuote) return null
  const { reason: error, setUnreadable: onInvalidChange } = quote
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
            <DateField
              value={field.value ?? ''}
              onChange={field.onChange}
              onInvalidChange={onInvalidChange}
              minDate={viennaToday()}
              className="max-sm:min-h-11"
              required
              aria-invalid={Boolean(error)}
            />
          </FormControl>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </FormItem>
      )}
    />
  )
}
