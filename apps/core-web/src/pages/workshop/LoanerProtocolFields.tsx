import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LoanerProtocolErrors } from './loaner-protocol-validation'

type ErrorKey = NonNullable<LoanerProtocolErrors[keyof LoanerProtocolErrors]>

function FieldError({ id, error }: { id: string; error?: ErrorKey }) {
  const { t } = useTranslation('workshop')
  if (!error) return null
  return (
    <p id={id} role='alert' className='text-sm text-destructive'>
      {t(`loaner.fieldError.${error}`)}
    </p>
  )
}

export function LoanerNumberField(props: {
  id: string
  label: string
  value: string
  error?: ErrorKey
  min?: number
  onChange: (value: string) => void
}) {
  const errorId = `${props.id}-error`
  return (
    <div className='space-y-2'>
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input
        id={props.id}
        type='number'
        inputMode='numeric'
        className='h-12 text-lg'
        value={props.value}
        min={props.min}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? errorId : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <FieldError id={errorId} error={props.error} />
    </div>
  )
}

export function LoanerLicenceField(props: {
  checked: boolean
  label: string
  error?: ErrorKey
  onChange: (checked: boolean) => void
}) {
  return (
    <div className='space-y-1'>
      <div className='flex items-center gap-3'>
        <Checkbox
          id='handover-licence'
          checked={props.checked}
          aria-invalid={Boolean(props.error)}
          aria-describedby={props.error ? 'handover-licence-error' : undefined}
          onCheckedChange={(checked) => props.onChange(checked === true)}
        />
        <Label htmlFor='handover-licence' className='text-base'>
          {props.label}
        </Label>
      </div>
      <FieldError id='handover-licence-error' error={props.error} />
    </div>
  )
}
