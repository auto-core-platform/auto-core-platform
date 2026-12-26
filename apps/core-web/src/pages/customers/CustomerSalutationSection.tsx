import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateCustomer } from '@/api/customers'
import { toastCustomerSaved } from '@/components/customers/customer-values'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  CUSTOMER_SALUTATION_VALUES,
  SALUTATION_OPTION_KEYS,
  NO_SALUTATION,
  fromSalutationSelectValue,
  toSalutationSelectValue,
  type CustomerSalutationValue,
} from '@/components/customers/customer-salutation-options'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'

type TextField = 'title' | 'title_suffix' | 'letter_salutation'


type Props = {
  customer: {
    id: string
    type: string
    salutation?: CustomerSalutationValue | null
    title?: string | null
    title_suffix?: string | null
    letter_salutation?: string | null
  }
  onSaveText: (field: TextField, value: string, startValue: string) => Promise<void> | void
  readOnly?: boolean
}

/** Salutation, titles and letter greeting on the customer detail page, edited in place. */
export function CustomerSalutationSection({ customer, onSaveText, readOnly = false }: Props) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()
  const saveSalutation = (salutation: CustomerSalutationValue | null) =>
    updateCustomer.mutateAsync({ id: customer.id, data: { salutation }, seen: { salutation: customer.salutation ?? null } }).then(
      (result) => toastCustomerSaved(result, t('detail.updated'), t('conflict.kept')),
      () => void toast.error(t('detail.updateFailed')),
    )
  const textFields = [
    { name: 'title', label: t('salutation.title'), placeholder: t('salutation.titlePlaceholder'), aria: t('salutation.aria.title') },
    {
      name: 'title_suffix',
      label: t('salutation.titleSuffix'),
      placeholder: t('salutation.titleSuffixPlaceholder'),
      aria: t('salutation.aria.titleSuffix'),
    },
    {
      name: 'letter_salutation',
      label: t('salutation.letterSalutation'),
      placeholder: t('salutation.letterPlaceholder'),
      aria: t('salutation.aria.letterSalutation'),
    },
  ] as const

  if (customer.type === 'COMPANY') return null

  return (
    <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
      <div>
        <div className='text-xs text-muted-foreground mb-1'>{t('salutation.label')}</div>
        {readOnly ? (
          <div className='py-1 text-sm'>
            {customer.salutation ? t(SALUTATION_OPTION_KEYS[customer.salutation]) : t('salutation.none')}
          </div>
        ) : (
          <Select
            value={toSalutationSelectValue(customer.salutation)}
            onValueChange={(value) => void saveSalutation(fromSalutationSelectValue(value))}
          >
            <SelectTrigger aria-label={t('salutation.aria.salutation')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_SALUTATION}>{t('salutation.none')}</SelectItem>
              {CUSTOMER_SALUTATION_VALUES.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(SALUTATION_OPTION_KEYS[value])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {textFields.map(({ name, label, placeholder, aria }) => (
        <div key={name}>
          <div className='text-xs text-muted-foreground mb-1'>{label}</div>
          <InlineEdit
            value={customer[name]}
            onSave={(nextValue, startValue) => onSaveText(name, nextValue, startValue)}
            maxLength={CUSTOMER_FIELD_MAX_LENGTH[name]}
            placeholder={placeholder}
            emptyText={readOnly ? '—' : t('salutation.empty')}
            ariaLabel={aria}
            readOnly={readOnly}
          />
        </div>
      ))}
    </div>
  )
}
