import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import {
  CUSTOMER_SALUTATION_VALUES,
  SALUTATION_OPTION_KEYS,
  NO_SALUTATION,
  fromSalutationSelectValue,
  toSalutationSelectValue,
} from './customer-salutation-options'

type TextField = 'title' | 'title_suffix' | 'letter_salutation'

type TextFieldSpec = { name: TextField; label: string; placeholder: string }

function useTextFields(): readonly TextFieldSpec[] {
  const { t } = useTranslation('customers')
  return [
    { name: 'title', label: t('salutation.title'), placeholder: t('salutation.titlePlaceholder') },
    { name: 'title_suffix', label: t('salutation.titleSuffix'), placeholder: t('salutation.titleSuffixPlaceholder') },
    { name: 'letter_salutation', label: t('salutation.letterSalutation'), placeholder: t('salutation.letterPlaceholder') },
  ]
}

/** Salutation, titles and letter greeting of the customer form (a private person only; a company has none). */
export function CustomerSalutationFields({ control }: { control: Control<Partial<Customer>> }) {
  const { t } = useTranslation('customers')
  const textFields = useTextFields()
  const type = useWatch({ control, name: 'type' })
  if (type === 'COMPANY') return null

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <FormField
        control={control}
        name="salutation"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('salutation.label')}</FormLabel>
            <Select
              value={toSalutationSelectValue(field.value)}
              onValueChange={(value) => field.onChange(fromSalutationSelectValue(value))}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value={NO_SALUTATION}>{t('salutation.none')}</SelectItem>
                {CUSTOMER_SALUTATION_VALUES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(SALUTATION_OPTION_KEYS[value])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      {textFields.map(({ name, label, placeholder }) => (
        <FormField
          key={name}
          control={control}
          name={name}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{label}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  value={field.value ?? ''}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH[name]}
                  placeholder={placeholder}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      ))}
    </div>
  )
}
