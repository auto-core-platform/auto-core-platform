import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, VENDOR_PHONE_MAX_LENGTH } from './vendor-fields'
import type { VendorCreateErrorKey, VendorCreateErrors, VendorDetailsDraft, VendorDetailsField } from './vendor-create-details'

export type DetailsProps = {
  draft: VendorDetailsDraft
  errors: VendorCreateErrors
  onChange: (field: VendorDetailsField, value: string) => void
}

export function useCreateErrorText() {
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

/** Letterhead, upper part: address and phone, before the e-mail. */
export function VendorLetterheadFields(props: DetailsProps) {
  const { t } = useTranslation('finance')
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
export function VendorTermsFields({ canEditBank, ...props }: DetailsProps & { canEditBank: boolean }) {
  const { t } = useTranslation('finance')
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
