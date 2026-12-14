import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/** Visual required marker (no DOM text, so the accessible label name stays unchanged). */
const REQUIRED_LABEL_CLASS = "after:ml-0.5 after:text-destructive after:content-['*']"

/** A labelled required input of the intake dialog: asterisk plus label and `aria-required`. */
export function RequiredField({
  label,
  value,
  onChange,
  autoComplete,
  className,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete?: string
  className?: string
}) {
  const id = useId()
  return (
    <div className={cn('space-y-1', className)}>
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <Input id={id} aria-required autoComplete={autoComplete} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}
