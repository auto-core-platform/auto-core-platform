import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorCode, getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import {
  addressFieldForErrorCode,
  toAddressDraft,
  toAddressPayload,
  type VendorAddressDraft,
  type VendorAddressField,
} from './vendor-address'

type FieldProps = {
  field: VendorAddressField
  label: string
  draft: VendorAddressDraft
  error: string | null
  onChange: (field: VendorAddressField, value: string) => void
  inputClassName?: string
  maxLength?: number
  autoCapitalize?: string
  readOnly?: boolean
}

function AddressField({ field, label, draft, error, onChange, inputClassName, maxLength, autoCapitalize, readOnly }: FieldProps) {
  const id = `vendor-address-${field}`
  return (
    <div className='grid gap-2'>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={draft[field]}
        maxLength={maxLength}
        readOnly={readOnly}
        autoCapitalize={autoCapitalize}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`max-sm:min-h-11 ${inputClassName ?? ''}`}
        onChange={(event) => onChange(field, event.target.value)}
      />
      {error && (
        <p id={`${id}-error`} role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
    </div>
  )
}

/** Address, country and VAT ID of a vendor (AUT-1829). Country and VAT ID tell whether a bill is an EU purchase. */
export function VendorAddressCard({ vendor, canEdit }: { vendor: Vendor; canEdit: boolean }) {
  const { t } = useTranslation('finance')
  const updateVendor = useUpdateVendor()
  const [draft, setDraft] = useState(() => toAddressDraft(vendor))
  const [fieldError, setFieldError] = useState<{ field: VendorAddressField; text: string } | null>(null)

  const setField = (field: VendorAddressField, value: string) => {
    setFieldError(null)
    setDraft((previous) => ({ ...previous, [field]: value }))
  }

  const errorFor = (field: VendorAddressField) => (fieldError?.field === field ? fieldError.text : null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFieldError(null)
    try {
      await updateVendor.mutateAsync({ id: vendor.id, data: toAddressPayload(draft) })
      toast.success(t('vendors.detail.address.saved'))
    } catch (error: unknown) {
      const field = addressFieldForErrorCode(getErrorCode(error))
      if (field) {
        setFieldError({ field, text: getErrorMessage(error) })
        return
      }
      toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.address.saveFailed')))
    }
  }

  const shared = { draft, onChange: setField, readOnly: !canEdit }
  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('vendors.detail.address.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className='grid gap-4' data-testid='vendor-address-form'>
          <AddressField {...shared} field='street' label={t('vendors.detail.address.street')} error={errorFor('street')} />
          <div className='grid grid-cols-3 gap-4'>
            <AddressField {...shared} field='zip' label={t('vendors.detail.address.zip')} error={errorFor('zip')} />
            <div className='col-span-2'>
              <AddressField {...shared} field='city' label={t('vendors.detail.address.city')} error={errorFor('city')} />
            </div>
          </div>
          <AddressField
            {...shared}
            field='country'
            label={t('vendors.detail.address.country')}
            error={errorFor('country')}
            maxLength={2}
            autoCapitalize='characters'
            inputClassName='uppercase'
          />
          <AddressField
            {...shared}
            field='vatId'
            label={t('vendors.detail.address.vatId')}
            error={errorFor('vatId')}
            autoCapitalize='characters'
            inputClassName='uppercase'
          />
          {canEdit && (
            <Button type='submit' className='max-sm:min-h-11' disabled={updateVendor.isPending}>
              {t('vendors.detail.address.save')}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  )
}
