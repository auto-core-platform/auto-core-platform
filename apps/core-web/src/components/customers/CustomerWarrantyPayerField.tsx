import { useTranslation } from 'react-i18next'
import type { Control } from 'react-hook-form'

import type { Customer } from '@/api/types'
import { Checkbox } from '@/components/ui/checkbox'
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form'

/** AUT-4587: marks a customer that is offered first as payer of warranty and goodwill work. */
export function CustomerWarrantyPayerField({ control }: { control: Control<Partial<Customer>> }) {
  const { t } = useTranslation('customers')

  return (
    <FormField
      control={control}
      name="is_warranty_payer"
      render={({ field }) => (
        <FormItem className="flex min-h-11 flex-row items-center gap-2 space-y-0">
          <FormControl>
            <Checkbox checked={field.value ?? false} onCheckedChange={(checked) => field.onChange(checked === true)} />
          </FormControl>
          <FormLabel>{t('dialog.warrantyPayer')}</FormLabel>
        </FormItem>
      )}
    />
  )
}
