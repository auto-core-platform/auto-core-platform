import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorCode, getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { diffVendorFields, useVendorConflict, useVendorFieldDraft } from './vendor-concurrent-edit'
import { VendorConflictNotice } from './VendorConflictNotice'
import { VendorDuplicateHint } from './vendor-duplicate'
import { useVendorUnsaved } from './vendor-unsaved'
import { VendorUnsavedBadge } from './VendorUnsavedGuard'
import {
  ADDRESS_FIELD_BY_PAYLOAD_KEY,
  addressFieldForErrorCode,
  toAddressDraft,
  toAddressPayload,
  type VendorAddressDraft,
  type VendorAddressField,
  type VendorAddressPayload,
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
  const { draft, base, setField: setDraftField, reset, rebase } = useVendorFieldDraft(toAddressDraft(vendor))
  const conflicts = useVendorConflict(vendor.id)
  const [fieldError, setFieldError] = useState<{ field: VendorAddressField; text: string } | null>(null)

  const setField = (field: VendorAddressField, value: string) => {
    setFieldError(null)
    setDraftField(field, value)
  }

  const errorFor = (field: VendorAddressField) => (fieldError?.field === field ? fieldError.text : null)

  const save = async () => {
    setFieldError(null)
    conflicts.clear()
    const changes = diffVendorFields(toAddressPayload(draft), toAddressPayload(base))
    if (changes.isEmpty) {
      toast.info(t('vendors.detail.conflict.noChanges'))
      return true
    }
    try {
      const saved = await updateVendor.mutateAsync({ id: vendor.id, data: { ...changes.data, expected: changes.expected } })
      reset(toAddressDraft(saved as Vendor))
      toast.success(t('vendors.detail.address.saved'))
      return true
    } catch (error: unknown) {
      if (await conflicts.handle(error, (current) => rebase(toAddressDraft(current)))) return false
      const field = addressFieldForErrorCode(getErrorCode(error))
      if (field) {
        setFieldError({ field, text: getErrorMessage(error) })
        return false
      }
      toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.address.saveFailed')))
      return false
    }
  }

  const dirty = canEdit && !diffVendorFields(toAddressPayload(draft), toAddressPayload(base)).isEmpty
  const formRef = useVendorUnsaved({ title: t('vendors.detail.address.title'), dirty, save })

  const shared = { draft, onChange: setField, readOnly: !canEdit }
  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-base font-semibold'>{t('vendors.detail.address.title')}</CardTitle>
          <VendorUnsavedBadge dirty={dirty} />
        </div>
      </CardHeader>
      <CardContent>
        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
          className='grid gap-4' data-testid='vendor-address-form'>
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
          <VendorDuplicateHint enabled={canEdit} vatId={draft.vatId} excludeId={vendor.id} />
          {conflicts.conflict && (
            <VendorConflictNotice
              actor={conflicts.conflict.actor}
              loadFailed={!conflicts.conflict.current}
              values={conflicts.conflict.fields.map((key) => {
                const field = ADDRESS_FIELD_BY_PAYLOAD_KEY[key as keyof VendorAddressPayload]
                return {
                  label: t(`vendors.detail.address.${field}`),
                  value: conflicts.conflict?.current && toAddressDraft(conflicts.conflict.current)[field],
                }
              })}
              hint={t('vendors.detail.conflict.resaveHint')}
            />
          )}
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
