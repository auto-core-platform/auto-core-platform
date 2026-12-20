import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import { describeAddressFieldError } from './customer-address-error'
import type { CustomerDetailResponse } from './customer-detail-model'

const FIELDS = ['address_street', 'address_zip', 'address_city', 'address_country'] as const
type AddressField = (typeof FIELDS)[number]
type Draft = Record<AddressField, string>
type Errors = Partial<Record<AddressField, string>>

const toDraft = (customer: CustomerDetailResponse): Draft => ({
  address_street: customer.address_street ?? '',
  address_zip: customer.address_zip ?? '',
  address_city: customer.address_city ?? '',
  address_country: customer.address_country ?? '',
})

/** Street, ZIP, city and country saved in one PATCH, so a move between ZIP formats (AT → DE) needs one step (AUT-2828). */
export function CustomerAddressBlockEditor({ customer }: { customer: CustomerDetailResponse }) {
  const { t, i18n } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(() => toDraft(customer))
  const [errors, setErrors] = useState<Errors>({})

  const labels: Record<AddressField, string> = {
    address_street: t('detail.fields.street'),
    address_zip: t('detail.fields.zip'),
    address_city: t('detail.fields.city'),
    address_country: t('detail.fields.country'),
  }

  const reasonsFor = (error: unknown): Errors => {
    const context = { country: draft.address_country, zip: draft.address_zip, language: i18n.language }
    const next: Errors = {}
    for (const field of ['address_zip', 'address_country'] as const) {
      const reason = describeAddressFieldError(error, field, t, context)
      if (reason) next[field] = reason
    }
    return next
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const stored = toDraft(customer)
    const data = Object.fromEntries(FIELDS.filter((field) => draft[field] !== stored[field]).map((field) => [field, draft[field]]))
    if (Object.keys(data).length === 0) return setOpen(false)
    try {
      await updateCustomer.mutateAsync({ id: customer.id, data })
      toast.success(t('detail.updated'))
      setErrors({})
      setOpen(false)
    } catch (error) {
      const next = reasonsFor(error)
      setErrors(next)
      if (Object.keys(next).length === 0) toast.error(t('detail.updateFailed'))
    }
  }

  if (!open) {
    return (
      <Button
        type='button'
        variant='link'
        size='sm'
        className='h-auto min-h-11 px-0'
        data-action-exempt='ui-state'
        data-testid='customer-address-block-open'
        onClick={() => {
          setDraft(toDraft(customer))
          setErrors({})
          setOpen(true)
        }}
      >
        {t('detail.addressBlock.editBlock')}
      </Button>
    )
  }

  return (
    <form onSubmit={submit} className='space-y-2 rounded-md border p-3' data-testid='customer-address-block' aria-label={t('detail.addressBlock.blockTitle')}>
      {FIELDS.map((field) => (
        <div key={field}>
          <label className='mb-1 block text-xs text-muted-foreground' htmlFor={`address-block-${field}`}>{labels[field]}</label>
          <Input
            id={`address-block-${field}`}
            className='min-h-11'
            value={draft[field]}
            maxLength={CUSTOMER_FIELD_MAX_LENGTH[field]}
            disabled={updateCustomer.isPending}
            aria-invalid={errors[field] ? true : undefined}
            aria-describedby={errors[field] ? `address-block-${field}-error` : undefined}
            onChange={(event) => setDraft((prev) => ({ ...prev, [field]: event.target.value }))}
          />
          {errors[field] ? (
            <p id={`address-block-${field}-error`} role='alert' className='mt-1 text-xs text-destructive'>{errors[field]}</p>
          ) : null}
        </div>
      ))}
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' className='min-h-11' disabled={updateCustomer.isPending}>{t('detail.addressBlock.save')}</Button>
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => setOpen(false)}>
          {t('detail.addressBlock.cancel')}
        </Button>
      </div>
    </form>
  )
}
