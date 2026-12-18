import { DisabledReason } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import { isValidCustomerVatId } from './customer-field-rules'

type TextName = 'address_street' | 'address_zip' | 'address_city' | 'address_country' | 'vat_id'

/** Visual required marker (no DOM text, so the accessible label name stays unchanged). */

/** The required marker class when the field is required, else nothing. */
export function requiredLabelClass(required: boolean): string | undefined {
  return required ? REQUIRED_LABEL_CLASS : undefined
}

/** Reason line under the disabled create/save button of the customer dialog. */
export function CustomerBlockedReason({ reason }: { reason?: string }) {
  if (!reason) return null
  return <DisabledReason id="customer-dialog-blocked-reason" reason={reason} className="sm:text-right" />
}

const isBlank = (value: unknown) => (value ?? '').toString().trim().length === 0

function TextField({
  control,
  name,
  label,
  className,
  orderHint,
  formatRule,
}: {
  control: Control<Partial<Customer>>
  name: TextName
  label: string
  className?: string
  /** Set for a field an order needs (never the customer itself): the short hint shown while it is blank (AUT-2711). */
  orderHint?: string
  /** Optional format rule: a non-blank value that fails it shows `message`. */
  formatRule?: { isValid: (value: string) => boolean; message: string }
}) {
  return (
    <FormField
      control={control}
      name={name}
      rules={{
        validate: (value) => {
          const text = (value ?? '').toString()
          return !formatRule || formatRule.isValid(text) || formatRule.message
        },
      }}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input
              aria-describedby={orderHint && isBlank(field.value) ? `${name}-order-hint` : undefined}
              {...field}
              value={field.value ?? ''}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH[name]}
            />
          </FormControl>
          {orderHint && isBlank(field.value) ? (
            <p id={`${name}-order-hint`} className="text-xs text-muted-foreground">{orderHint}</p>
          ) : null}
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

/** Street, ZIP and city stay visible in the main form: an order needs them, creating the customer does not (AUT-2711). */
export function CustomerRequiredAddressFields({ control }: { control: Control<Partial<Customer>> }) {
  const { t } = useTranslation('customers')
  const hint = t('dialog.neededForOrders')
  return (
    <div className="space-y-4">
      <h4 className="font-medium">{t('dialog.addressSection')}</h4>
      <TextField control={control} name="address_street" label={t('dialog.street')} orderHint={hint} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <TextField control={control} name="address_zip" label={t('dialog.zip')} orderHint={hint} />
        <TextField control={control} name="address_city" label={t('dialog.city')} className="sm:col-span-2" orderHint={hint} />
      </div>
    </div>
  )
}

/** VAT id (companies only) and country of the collapsed customer form section. */
export function CustomerAddressFields({ control }: { control: Control<Partial<Customer>> }) {
  const { t } = useTranslation('customers')
  const type = useWatch({ control, name: 'type' })
  return (
    <>
      {type === 'COMPANY' ? <TextField control={control} name="vat_id" label={t('dialog.vatId')} formatRule={{ isValid: isValidCustomerVatId, message: t('dialog.errors.vatId') }} /> : null}
      <TextField control={control} name="address_country" label={t('dialog.country')} />
    </>
  )
}
