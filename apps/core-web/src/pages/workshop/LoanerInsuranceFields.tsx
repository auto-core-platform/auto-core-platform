import { useTranslation } from 'react-i18next'

import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Insurance = { note: string; validUntil: string }

/** Insurance part of the loaner vehicle form: free note and last day of the cover. */
export function LoanerInsuranceFields({ value, onChange }: { value: Insurance; onChange: (value: Insurance) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor='loaner-edit-insurance'>{t('loaner.manage.insuranceNote')}</Label>
        <Input id='loaner-edit-insurance' className='h-11' value={value.note} onChange={(event) => onChange({ ...value, note: event.target.value })} />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='loaner-edit-insurance-until'>{t('loaner.manage.insuranceValidUntil')}</Label>
        <DateField id='loaner-edit-insurance-until' className='h-11' value={value.validUntil} onChange={(validUntil) => onChange({ ...value, validUntil })} />
      </div>
    </>
  )
}
