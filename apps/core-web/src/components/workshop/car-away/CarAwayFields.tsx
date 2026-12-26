import type { ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      {children}
    </div>
  )
}

export function ChoiceField({
  id,
  label,
  value,
  options,
  placeholder,
  required,
  onChange,
}: {
  id: string
  label: string
  value: string
  options: ReadonlyArray<{ value: string; label: string }>
  placeholder: string
  required?: boolean
  onChange: (value: string) => void
}) {
  return (
    <Field id={id} label={label} required={required}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="min-h-11" aria-required={required}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
