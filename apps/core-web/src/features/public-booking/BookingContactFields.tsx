import { useTranslation } from 'react-i18next'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { BookingFieldErrors } from './booking-errors'
import type { ContactValues } from './booking-validation'
import { Textarea } from '@/components/ui/textarea'

type BookingContactFieldsProps = {
  values: ContactValues
  errors: BookingFieldErrors
  onChange: (next: ContactValues) => void
}

type FieldSpec = {
  key: keyof ContactValues
  labelKey: 'name' | 'email' | 'plate' | 'phone' | 'vehicle'
  type?: string
  autoComplete: string
  inputMode?: 'email' | 'tel'
  autoCorrect?: 'off'
  autoCapitalize?: 'none' | 'characters'
  spellCheck?: boolean
  required?: boolean
}

const FIELDS: FieldSpec[] = [
  { key: 'name', labelKey: 'name', autoComplete: 'name', required: true },
  {
    key: 'email',
    labelKey: 'email',
    type: 'email',
    autoComplete: 'email',
    inputMode: 'email',
    autoCorrect: 'off',
    autoCapitalize: 'none',
    spellCheck: false,
    required: true,
  },
  {
    key: 'plate',
    labelKey: 'plate',
    autoComplete: 'off',
    autoCapitalize: 'characters',
    spellCheck: false,
    required: true,
  },
  {
    key: 'phone',
    labelKey: 'phone',
    type: 'tel',
    autoComplete: 'tel',
    inputMode: 'tel',
  },
  { key: 'vehicleLabel', labelKey: 'vehicle', autoComplete: 'off' },
]

const MAX_LENGTH: Record<keyof ContactValues, number> = {
  name: 120,
  email: 254,
  plate: 20,
  phone: 40,
  vehicleLabel: 120,
  message: 500,
}

/** The only fields the ADR allows (§9.4): name, email, plate, and optional phone, vehicle and message. */
export function BookingContactFields({ values, errors, onChange }: BookingContactFieldsProps) {
  const { t } = useTranslation('workshop')
  const set = (key: keyof ContactValues, value: string) => onChange({ ...values, [key]: value })
  return (
    <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
      {FIELDS.map((field) => (
        <div key={field.key} className='space-y-1.5'>
          <Label htmlFor={`booking-${field.key}`} className={field.required ? REQUIRED_LABEL_CLASS : undefined}>
            {t(`publicBooking.fields.${field.labelKey}`)}
          </Label>
          <Input
            id={`booking-${field.key}`}
            type={field.type ?? 'text'}
            inputMode={field.inputMode}
            autoComplete={field.autoComplete}
            autoCorrect={field.autoCorrect}
            autoCapitalize={field.autoCapitalize}
            spellCheck={field.spellCheck}
            enterKeyHint='next'
            aria-required={field.required || undefined}
            className='bg-card aria-invalid:border-destructive'
            maxLength={MAX_LENGTH[field.key]}
            value={values[field.key]}
            onChange={(event) => set(field.key, event.target.value)}
            {...fieldInvalidProps(`booking-${field.key}-error`, errors[field.key])}
          />
          <FieldError id={`booking-${field.key}-error`} message={errors[field.key]} />
        </div>
      ))}
      <div className='space-y-1.5 sm:col-span-2'>
        <Label htmlFor='booking-message'>{t('publicBooking.fields.message')}</Label>
        <Textarea
          id='booking-message'
          rows={3}
          maxLength={MAX_LENGTH.message}
          value={values.message}
          onChange={(event) => set('message', event.target.value)}
          className='bg-card aria-invalid:border-destructive'
          {...fieldInvalidProps('booking-message-error', errors.message)}
        />
        <FieldError id='booking-message-error' message={errors.message} />
      </div>
    </div>
  )
}
