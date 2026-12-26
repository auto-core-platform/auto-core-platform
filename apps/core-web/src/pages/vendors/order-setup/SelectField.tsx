import { Label } from '@/components/ui/label'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'

export function SelectField({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={`min-h-11 w-full rounded-md border bg-background px-3 ${mobileFieldTextClass}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
