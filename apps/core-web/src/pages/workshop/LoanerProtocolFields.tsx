import { useTranslation } from 'react-i18next'
import { loanerLimitMessage } from './loaner-limit-issues'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LoanerProtocolErrors } from './loaner-protocol-validation'
import { Textarea } from '@/components/ui/textarea'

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
  /** Coded API error shown at the field (`errors:codes.<code>`). */
  limitCode?: string
  min?: number
  onChange: (value: string) => void
}) {
  const errorId = `${props.id}-error`
  const invalid = Boolean(props.error || props.limitCode)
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
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <FieldError id={errorId} error={props.error} />
      {props.limitCode && !props.error ? (
        <p id={errorId} role='alert' className='text-sm text-destructive'>
          {loanerLimitMessage(props.limitCode)}
        </p>
      ) : null}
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

export function LoanerDamageField(props: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-2'>
      <Label htmlFor='return-damage'>{t('loaner.damageIn')}</Label>
      <Textarea
        id='return-damage'
        className='flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  )
}
