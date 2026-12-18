import type { WarrantyClaimType } from '@/api/types'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { warrantyClaimTypeOptions } from './warranty-claim-form'

type WarrantyClaimTypeFieldProps = {
  id: string
  label: string
  ariaLabel: string
  value: WarrantyClaimType
  onChange: (value: WarrantyClaimType) => void
  disabled?: boolean
  required?: boolean
}

/** The claim type select shared by the create dialog and the editor. */
export function WarrantyClaimTypeField({
  id,
  label,
  ariaLabel,
  value,
  onChange,
  disabled,
  required,
}: WarrantyClaimTypeFieldProps) {
  return (
    <div className='space-y-1.5'>
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      <Select value={value} onValueChange={(next) => onChange(next as WarrantyClaimType)} disabled={disabled}>
        <SelectTrigger id={id} aria-label={ariaLabel} aria-required={required ? 'true' : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {warrantyClaimTypeOptions().map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
