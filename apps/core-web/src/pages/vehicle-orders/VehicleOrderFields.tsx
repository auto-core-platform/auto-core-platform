import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { PurchaseVendorPicker } from '@/pages/vehicle-stock/PurchaseVendorPicker'
import { isValidModelYear, ORDER_CAR_KINDS, toOrderCarKind, type VehicleOrderForm } from './vehicle-order-form'

function Field({
  label,
  required,
  children,
}: {
  label: string
  required?: boolean
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      {children(id)}
    </div>
  )
}

type FieldsProps = {
  form: VehicleOrderForm
  onChange: (patch: Partial<VehicleOrderForm>) => void
  disabled: boolean
}

function TextField({
  name,
  label,
  required,
  maxLength = 200,
  form,
  onChange,
  disabled,
}: FieldsProps & {
  name: 'make' | 'model' | 'variant' | 'color' | 'interior' | 'supplierNumber'
  label: string
  required?: boolean
  maxLength?: number
}) {
  return (
    <Field label={label} required={required}>
      {(id) => (
        <Input
          id={id}
          className="max-sm:min-h-11"
          maxLength={maxLength}
          aria-required={required || undefined}
          disabled={disabled}
          value={form[name]}
          onChange={(event) => onChange({ [name]: event.target.value })}
        />
      )}
    </Field>
  )
}

export function VehicleOrderCarFields({ locked, ...fieldProps }: FieldsProps & { locked: boolean }) {
  const { t } = useTranslation('vehicleStock')
  const { form, onChange } = fieldProps
  const disabled = fieldProps.disabled || locked
  const props = { ...fieldProps, disabled }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('orders.sections.car')}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField {...props} name="make" label={t('orders.fields.make')} required />
        <TextField {...props} name="model" label={t('orders.fields.model')} required />
        <TextField {...props} name="variant" label={t('orders.fields.variant')} />
        <TextField {...props} name="color" label={t('orders.fields.color')} />
        <TextField {...props} name="interior" label={t('orders.fields.interior')} />
        <Field label={t('orders.fields.modelYear')}>
          {(id) => (
            <Input
              id={id}
              className="max-sm:min-h-11"
              inputMode="numeric"
              maxLength={4}
              disabled={disabled}
              aria-invalid={!isValidModelYear(form.modelYear) || undefined}
              value={form.modelYear}
              onChange={(event) => onChange({ modelYear: event.target.value })}
            />
          )}
        </Field>
        <Field label={t('orders.fields.role')}>
          {(id) => (
            <select
              id={id}
              className={cn(mobileNativeSelectClass, 'max-sm:min-h-11 disabled:opacity-50')}
              disabled={disabled}
              value={form.role}
              onChange={(event) => onChange({ role: toOrderCarKind(event.target.value) })}
            >
              {ORDER_CAR_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`orders.roles.${kind}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('orders.fields.listPrice')}>
          {(id) => (
            <NumberField
              id={id}
              kind="amount"
              className="max-sm:min-h-11"
              // The list price is not part of what the customer signs.
              disabled={fieldProps.disabled}
              value={form.listPrice}
              onValueChange={(listPrice) => onChange({ listPrice })}
            />
          )}
        </Field>
      </CardContent>
    </Card>
  )
}

export function VehicleOrderSupplierFields({
  seesExpectedPrice,
  vendorRequired,
  ...props
}: FieldsProps & { seesExpectedPrice: boolean; vendorRequired: boolean }) {
  const { t } = useTranslation('vehicleStock')
  const { form, onChange, disabled } = props
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('orders.sections.supplier')}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className={vendorRequired ? REQUIRED_LABEL_CLASS : undefined}>{t('orders.fields.vendor')}</Label>
          <PurchaseVendorPicker
            value={form.vendorId}
            disabled={disabled}
            required={vendorRequired}
            onChange={(vendorId) => onChange({ vendorId })}
          />
        </div>
        <TextField {...props} name="supplierNumber" label={t('orders.fields.supplierNumber')} maxLength={100} />
        {seesExpectedPrice ? (
          <Field label={t('orders.fields.expectedPrice')}>
            {(id) => (
              <NumberField
                id={id}
                kind="amount"
                className="max-sm:min-h-11"
                disabled={disabled}
                value={form.expectedPrice}
                onValueChange={(expectedPrice) => onChange({ expectedPrice })}
              />
            )}
          </Field>
        ) : null}
        <Field label={t('orders.fields.taxBasis')}>
          {(id) => (
            <select
              id={id}
              className={cn(mobileNativeSelectClass, 'max-sm:min-h-11 disabled:opacity-50')}
              disabled={disabled}
              value={form.taxBasis}
              onChange={(event) =>
                onChange({ taxBasis: event.target.value === 'EU_TAX_FREE' ? 'EU_TAX_FREE' : 'VAT_SHOWN' })
              }
            >
              <option value="VAT_SHOWN">{t('orders.taxBasis.VAT_SHOWN')}</option>
              <option value="EU_TAX_FREE">{t('orders.taxBasis.EU_TAX_FREE')}</option>
            </select>
          )}
        </Field>
      </CardContent>
    </Card>
  )
}
