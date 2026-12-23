import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { todayIso, type VendorBankConfirmation } from './vendor-bank'

/** Who at the supplier confirmed the new IBAN by phone, and when (AUT-3702). */
export function VendorBankConfirmationFields({
  value,
  onChange,
}: {
  value: VendorBankConfirmation
  onChange: (next: VendorBankConfirmation) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <fieldset className='grid gap-3 rounded-md border p-3' data-testid='vendor-bank-confirmation'>
      <legend className='px-1 text-sm font-medium'>{t('vendors.detail.bank.confirmTitle')}</legend>
      <div className='grid gap-2'>
        <Label htmlFor='vendor-bank-confirm-name'>{t('vendors.detail.bank.confirmName')} *</Label>
        <Input
          id='vendor-bank-confirm-name'
          className='max-sm:min-h-11'
          autoComplete='off'
          maxLength={200}
          aria-required
          value={value.contactName}
          onChange={(event) => onChange({ ...value, contactName: event.target.value })}
        />
      </div>
      <div className='grid gap-2'>
        <Label htmlFor='vendor-bank-confirm-date'>{t('vendors.detail.bank.confirmDate')} *</Label>
        <DateField
          id='vendor-bank-confirm-date'
          maxDate={todayIso()}
          required
          value={value.confirmedOn}
          onChange={(confirmedOn) => onChange({ ...value, confirmedOn })}
        />
      </div>
    </fieldset>
  )
}
