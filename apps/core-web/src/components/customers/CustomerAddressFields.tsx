import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'

type TextName = 'address_street' | 'address_zip' | 'address_city' | 'address_country' | 'vat_id'

function TextField({
  control,
  name,
  label,
  className,
}: {
  control: Control<Partial<Customer>>
  name: TextName
  label: string
  className?: string
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input {...field} value={field.value ?? ''} maxLength={CUSTOMER_FIELD_MAX_LENGTH[name]} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

/** VAT id (companies only) and postal address of the customer form. */
export function CustomerAddressFields({ control }: { control: Control<Partial<Customer>> }) {
  const { t } = useTranslation('customers')
  const type = useWatch({ control, name: 'type' })
  return (
    <>
      {type === 'COMPANY' ? <TextField control={control} name="vat_id" label={t('dialog.vatId')} /> : null}
      <div className="space-y-4">
        <h4 className="font-medium">{t('dialog.addressSection')}</h4>
        <TextField control={control} name="address_street" label={t('dialog.street')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField control={control} name="address_zip" label={t('dialog.zip')} />
          <TextField control={control} name="address_city" label={t('dialog.city')} className="sm:col-span-2" />
        </div>
        <TextField control={control} name="address_country" label={t('dialog.country')} />
      </div>
    </>
  )
}
