import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { NewRecordValues } from '@/features/booking-requests/new-record-fields'

type Field = keyof NewRecordValues

type FieldsProps = { values: NewRecordValues; onEdit: (field: Field, value: string) => void }

const INPUT: Record<Field, { type?: string; maxLength: number }> = {
  firstName: { maxLength: 120 },
  lastName: { maxLength: 120 },
  companyName: { maxLength: 200 },
  phone: { type: 'tel', maxLength: 40 },
  email: { type: 'email', maxLength: 254 },
  plate: { maxLength: 15 },
}

function RecordField({ field, required = false, values, onEdit }: FieldsProps & { field: Field; required?: boolean }) {
  const { t } = useTranslation('workshop')
  const id = `booking-request-new-${field}`
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {t(`bookingRequests.newRecord.${field}`)}
      </Label>
      <Input
        id={id}
        {...INPUT[field]}
        value={values[field]}
        aria-required={required || undefined}
        onChange={(event) => onEdit(field, event.target.value)}
      />
    </div>
  )
}

/** AUT-3807: what a new customer is stored with, prefilled from the request. */
export function NewCustomerFields({ company, ...props }: FieldsProps & { company: boolean }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" data-testid="booking-request-new-customer-fields">
      {company ? (
        <div className="sm:col-span-2">
          <RecordField field="companyName" required {...props} />
        </div>
      ) : (
        <>
          <RecordField field="firstName" {...props} />
          <RecordField field="lastName" {...props} />
        </>
      )}
      <RecordField field="phone" {...props} />
      <RecordField field="email" {...props} />
    </div>
  )
}

export function NewVehicleFields(props: FieldsProps) {
  return <RecordField field="plate" required {...props} />
}
