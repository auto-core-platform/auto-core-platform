import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { normalizeApiError } from '@/api/api-error'
import { useUpdateVendor, useVendorBankHistory } from '@/api/vendors'
import type { Vendor, VendorBankChange } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { reportInvalidDateField } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { formatDate, formatDateTime } from '@/lib/format/display'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import {
  formatIban,
  isConfirmationComplete,
  needsIbanConfirmation,
  validateVendorBank,
  vendorBankErrorsFromIssues,
  type VendorBankConfirmation,
  type VendorBankErrors,
  type VendorBankField,
} from './vendor-bank'
import { VendorBankConfirmationFields } from './VendorBankConfirmationFields'

type Draft = Record<VendorBankField, string>

function BankHistory({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('finance')
  const { data, isLoading, isError } = useVendorBankHistory(vendorId)
  const render = (change: VendorBankChange) => (
    <li key={`${change.field}-${change.occurredAt}`} className='text-sm text-muted-foreground'>
      {t('vendors.detail.bank.change', {
        field: t(`vendors.detail.bank.fields.${change.field}`),
        date: formatDateTime(change.occurredAt),
        actor: change.actorEmail ?? t('vendors.detail.bank.unknownActor'),
        from: change.oldValue ?? t('vendors.detail.bank.empty'),
        to: change.newValue ?? t('vendors.detail.bank.empty'),
      })}
      {change.confirmation ? (
        <span className='block'>
          {t('vendors.detail.bank.confirmedBy', {
            name: change.confirmation.contactName,
            date: formatDate(change.confirmation.confirmedOn),
          })}
        </span>
      ) : null}
    </li>
  )
  let body
  if (isLoading) body = null
  else if (isError) body = <p role='alert' className='text-sm text-destructive'>{t('vendors.detail.bank.historyLoadFailed')}</p>
  else if (!data?.length) body = <p className='text-sm text-muted-foreground'>{t('vendors.detail.bank.historyEmpty')}</p>
  else body = <ul className='grid gap-1' data-testid='vendor-bank-history'>{data.map(render)}</ul>
  return (
    <div className='mt-4 grid gap-2 border-t pt-4'>
      <h3 className='text-sm font-medium'>{t('vendors.detail.bank.historyTitle')}</h3>
      {body}
    </div>
  )
}

/** IBAN and BIC of a vendor (AUT-1828). Invalid values are shown at the field; every change lands in the audit log. */
export function VendorBankCard({ vendor, canEdit }: { vendor: Vendor; canEdit: boolean }) {
  const { t } = useTranslation(['finance', 'errors'])
  const updateVendor = useUpdateVendor()
  const [draft, setDraft] = useState<Draft>({ iban: formatIban(vendor.iban), bic: vendor.bic ?? '' })
  const [errors, setErrors] = useState<VendorBankErrors>({})

  const [confirmation, setConfirmation] = useState<VendorBankConfirmation>({ contactName: '', confirmedOn: '' })
  const needsConfirmation = canEdit && needsIbanConfirmation(vendor.iban, draft.iban)
  const blockedReason =
    needsConfirmation && !isConfirmationComplete(confirmation)
      ? t('vendors.detail.bank.confirmMissing', { ns: 'finance' })
      : null

  const setField = (field: VendorBankField, value: string) => {
    setErrors((previous) => ({ ...previous, [field]: undefined }))
    setDraft((previous) => ({ ...previous, [field]: value }))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    // A half-typed date keeps the previous value: show it at the field instead of sending that.
    if (blockedReason || reportInvalidDateField(event.currentTarget)) return
    const found = validateVendorBank(draft)
    if (Object.keys(found).length > 0) {
      setErrors(found)
      return
    }
    try {
      await updateVendor.mutateAsync({ id: vendor.id, data: {
        iban: draft.iban,
        bic: draft.bic,
        bankConfirmation: needsConfirmation ? confirmation : undefined,
      } })
      toast.success(t('vendors.detail.bank.saved', { ns: 'finance' }))
    } catch (error: unknown) {
      const issues = vendorBankErrorsFromIssues(normalizeApiError(error)?.violations ?? [])
      if (Object.keys(issues).length > 0) setErrors(issues)
      else toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.bank.saveFailed', { ns: 'finance' })))
    }
  }

  const fields: Array<{ field: VendorBankField; placeholder?: string }> = [
    { field: 'iban', placeholder: t('vendors.detail.bank.ibanPlaceholder', { ns: 'finance' }) },
    { field: 'bic', placeholder: t('vendors.detail.bank.bicHint', { ns: 'finance' }) },
  ]

  return (
    <Card>
      <CardHeader>
        <div className='flex items-center gap-1'>
          <CardTitle className='text-base font-semibold'>{t('vendors.detail.bank.title', { ns: 'finance' })}</CardTitle>
          <InfoHint label={t('vendors.detail.bank.title', { ns: 'finance' })}>
            {t('vendors.detail.bank.auditInfo', { ns: 'finance' })}
          </InfoHint>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className='grid gap-4' data-testid='vendor-bank-form' noValidate>
          {fields.map(({ field, placeholder }) => (
            <div key={field} className='grid gap-2'>
              <Label htmlFor={`vendor-${field}`}>{t(`vendors.detail.bank.${field}`, { ns: 'finance' })}</Label>
              <Input
                id={`vendor-${field}`}
                className='max-sm:min-h-11'
                autoComplete='off'
                readOnly={!canEdit}
                value={draft[field]}
                placeholder={placeholder}
                aria-invalid={errors[field] ? true : undefined}
                aria-describedby={errors[field] ? `vendor-${field}-error` : undefined}
                onChange={(event) => setField(field, event.target.value)}
              />
              {errors[field] && (
                <p id={`vendor-${field}-error`} role='alert' className='text-sm text-destructive'>
                  {t(`codes.${errors[field]}`, { ns: 'errors' })}
                </p>
              )}
            </div>
          ))}
          {needsConfirmation && <VendorBankConfirmationFields value={confirmation} onChange={setConfirmation} />}
          {canEdit ? (
            <div className='grid gap-1'>
              <Button
                type='submit'
                className='max-sm:min-h-11'
                disabled={updateVendor.isPending || Boolean(blockedReason)}
                aria-describedby={disabledReasonDescribedBy('vendor-bank-reason', blockedReason)}
              >
                {t('vendors.detail.bank.save', { ns: 'finance' })}
              </Button>
              <DisabledReason id='vendor-bank-reason' reason={blockedReason} />
            </div>
          ) : (
            <p className='text-sm text-muted-foreground'>{t('vendors.detail.bank.readOnlyHint', { ns: 'finance' })}</p>
          )}
        </form>
        <BankHistory vendorId={vendor.id} />
      </CardContent>
    </Card>
  )
}
