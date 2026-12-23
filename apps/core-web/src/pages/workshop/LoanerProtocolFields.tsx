import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatLoanerKm } from './loaner-km'
import type { LoanerProtocolErrors } from './loaner-protocol-validation'
import { Textarea } from '@/components/ui/textarea'

type ErrorKey = NonNullable<LoanerProtocolErrors[keyof LoanerProtocolErrors]>

function FieldError({ id, error, text }: { id: string; error?: ErrorKey; text?: string }) {
  const { t } = useTranslation('workshop')
  if (!error && !text) return null
  return (
    <p id={id} role='alert' className='text-sm text-destructive'>
      {text ?? (error ? t(`loaner.fieldError.${error}`) : '')}
    </p>
  )
}

export function LoanerNumberField(props: {
  id: string
  label: string
  value: string
  error?: ErrorKey
  /** Ready-made message (e.g. a server rejection) shown instead of `error`. */
  errorText?: string
  onChange: (value: string) => void
}) {
  const errorId = `${props.id}-error`
  const hasError = Boolean(props.error || props.errorText)
  return (
    <div className='space-y-2'>
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input
        id={props.id}
        type='text'
        inputMode='numeric'
        className='h-12 text-lg'
        value={props.value}
        aria-invalid={hasError}
        aria-describedby={hasError ? errorId : undefined}
        onChange={(event) => props.onChange(event.target.value)}
        onBlur={() => {
          const formatted = formatLoanerKm(props.value)
          if (formatted !== props.value) props.onChange(formatted)
        }}
      />
      <FieldError id={errorId} error={props.error} text={props.errorText} />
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
