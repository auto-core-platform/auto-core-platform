import type { Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import { Checkbox } from '@/components/ui/checkbox'
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { InfoHint } from '@/components/ui/info-hint'

/** AUT-644: DE § 24 UStG; only a German tenant sees it. */
export function CustomerFlatRateFarmerField({ control, companyCountry }: { control: Control<Partial<Customer>>; companyCountry: string }) {
  const { t } = useTranslation('customers')
  if (companyCountry !== 'DE') return null
  return (
    <FormField
      control={control}
      name="vat_flat_rate_farmer"
      render={({ field }) => (
        <FormItem>
          <div className="flex min-h-11 items-center gap-2">
            <FormControl>
              <Checkbox checked={field.value === true} onCheckedChange={(checked) => field.onChange(checked === true)} />
            </FormControl>
            <FormLabel className="flex min-h-11 flex-1 items-center font-normal">{t('dialog.flatRateFarmer')}</FormLabel>
            <InfoHint label={t('dialog.flatRateFarmerInfoAria')}>{t('dialog.flatRateFarmerInfo')}</InfoHint>
          </div>
        </FormItem>
      )}
    />
  )
}
