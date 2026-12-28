import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, VENDOR_PHONE_MAX_LENGTH } from './vendor-fields'
import type { VendorCreateErrorKey, VendorCreateErrors, VendorDetailsDraft, VendorDetailsField } from './vendor-create-details'

type DetailsProps = {
  draft: VendorDetailsDraft
  errors: VendorCreateErrors
  onChange: (field: VendorDetailsField, value: string) => void
}

function useCreateErrorText() {
  const { t } = useTranslation(['finance', 'errors'])
  return (key: VendorCreateErrorKey | undefined) => (key ? t(key) : null)
}

type FieldProps = DetailsProps & { field: VendorDetailsField; label: string } & Pick<
    React.ComponentProps<typeof Input>,
    'type' | 'inputMode' | 'maxLength' | 'placeholder' | 'autoCapitalize' | 'className'
  >

function DetailField({ field, label, draft, errors, onChange, className, ...input }: FieldProps) {
  const errorText = useCreateErrorText()
  const id = `vendor-create-${field}`
  const error = errorText(errors[field])
  return (
    <div className='grid content-start gap-2'>
      <Label htmlFor={id}>{label}</Label>
      <Input
        {...input}
        id={id}
        autoComplete='off'
        className={`max-sm:min-h-11 ${className ?? ''}`}
        value={draft[field]}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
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

export function MoreDetailsToggle({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const { t } = useTranslation('finance')
  return (
    <Button type='button' variant='ghost' className='min-h-11 justify-start px-0' aria-expanded={expanded} data-action-exempt='ui-state' onClick={onToggle}>
      <ChevronDown className={expanded ? 'mr-2 h-4 w-4 rotate-180' : 'mr-2 h-4 w-4'} aria-hidden='true' />
      {t('vendors.dialog.moreDetails')}
    </Button>
  )
}

export function VendorEmailField({ value, error, onChange }: { value: string; error: VendorCreateErrorKey | undefined; onChange: (value: string) => void }) {
  const { t } = useTranslation('finance')
  const text = useCreateErrorText()(error)
  return (
    <div className='grid gap-2'>
      <Label htmlFor='email'>{t('columns.email')}</Label>
      <Input
        id='email'
        type='email'
        value={value}
        aria-invalid={text ? true : undefined}
        aria-describedby={text ? 'email-error' : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {text && (
        <p id='email-error' role='alert' className='text-sm text-destructive'>
          {text}
        </p>
      )}
    </div>
  )
}

/** Letterhead, upper part: address and phone, before the e-mail. */
export function VendorLetterheadFields({ expanded, ...props }: DetailsProps & { expanded: boolean }) {
  const { t } = useTranslation('finance')
  if (!expanded) return null
  return (
    <>
      <DetailField {...props} field='street' label={t('vendors.detail.address.street')} maxLength={200} />
      <div className='grid grid-cols-3 gap-4'>
        <DetailField {...props} field='zip' label={t('vendors.detail.address.zip')} maxLength={20} />
        <div className='col-span-2'>
          <DetailField {...props} field='city' label={t('vendors.detail.address.city')} maxLength={100} />
        </div>
      </div>
      <DetailField {...props} field='country' label={t('vendors.detail.address.country')} maxLength={2} autoCapitalize='characters' className='uppercase' />
      <DetailField {...props} field='phone' label={t('vendors.detail.contacts.phone')} type='tel' maxLength={VENDOR_PHONE_MAX_LENGTH} />
    </>
  )
}

/** Letterhead footer (VAT ID, IBAN) and our own terms with the supplier, after the e-mail. */
export function VendorTermsFields({ expanded, canEditBank, ...props }: DetailsProps & { expanded: boolean; canEditBank: boolean }) {
  const { t } = useTranslation('finance')
  if (!expanded) return null
  return (
    <>
      <DetailField {...props} field='vatId' label={t('vendors.detail.address.vatId')} maxLength={32} autoCapitalize='characters' className='uppercase' />
      {canEditBank && (
        <DetailField {...props} field='iban' label={t('vendors.detail.bank.iban')} maxLength={42} placeholder={t('vendors.detail.bank.ibanPlaceholder')} />
      )}
      <DetailField {...props} field='ownCustomerNumber' label={t('vendors.dialog.ownCustomerNumber')} maxLength={VENDOR_ACCOUNT_NUMBER_MAX_LENGTH} />
      <DetailField {...props} field='netDays' label={t('vendors.detail.paymentTerms.netDays')} inputMode='numeric' placeholder={t('vendors.detail.paymentTerms.netDaysHint')} />
      <div className='grid grid-cols-2 gap-4'>
        <DetailField {...props} field='skontoDays' label={t('vendors.detail.paymentTerms.skontoDays')} inputMode='numeric' />
        <DetailField {...props} field='skontoPercent' label={t('vendors.detail.paymentTerms.skontoPercent')} inputMode='decimal' />
      </div>
    </>
  )
}
