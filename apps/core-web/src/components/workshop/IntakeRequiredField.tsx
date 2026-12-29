import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

type FieldProps = {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete?: string
  className?: string
  /** Set when something jumps to the field. */
  id?: string
}

/** A labelled input of the intake dialog; a required one carries the asterisk and `aria-required`. */
export function IntakeField({
  label,
  value,
  onChange,
  autoComplete,
  className,
  id,
  required = false,
  type,
  inputMode,
  error,
}: FieldProps & { required?: boolean; type?: string; inputMode?: 'numeric'; error?: string }) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const errorId = error ? `${inputId}-error` : undefined
  return (
    <div className={cn('space-y-1', className)}>
      <Label htmlFor={inputId} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      <Input
        id={inputId}
        type={type}
        inputMode={inputMode}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <span id={errorId} className="text-destructive text-xs">{error}</span> : null}
    </div>
  )
}

/** A labelled required input of the intake dialog. */
export function RequiredField(props: FieldProps) {
  return <IntakeField {...props} required />
}
