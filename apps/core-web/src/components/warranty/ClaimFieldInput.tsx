import { useTranslation } from 'react-i18next'

import type { WarrantyClaimLine } from '@/api/types'
import type { WarrantyFieldSetting } from '@/api/warranty-brands'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useWarrantyFieldName } from './use-field-name'
import { WARRANTY_FIELD_KINDS } from './warranty-field-meta'

type ClaimFieldInputProps = {
  field: WarrantyFieldSetting
  value: string
  /** What ACP fills in when the field is left empty. */
  known: string
  lines: WarrantyClaimLine[]
  disabled: boolean
  onChange: (value: string) => void
}

function cleanNumber(raw: string, decimal: boolean): string {
  return decimal ? raw.replace(',', '.').replace(/[^\d.]/g, '') : raw.replace(/\D/g, '')
}

function ChoiceSelect({
  id,
  value,
  options,
  disabled,
  required,
  onChange,
}: {
  id: string
  value: string
  options: { value: string; label: string }[]
  disabled: boolean
  required: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className="min-h-11" aria-required={required}>
        <SelectValue placeholder={t('warranty.brand.choose')} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** One field of the brand: a line of the claim, a code from the list, a date, a number or text. */
export function ClaimFieldInput({ field, value, known, lines, disabled, onChange }: ClaimFieldInputProps) {
  const fieldName = useWarrantyFieldName()
  const kind = WARRANTY_FIELD_KINDS[field.key]
  const id = `warranty-field-${field.key}`
  const shared = { id, disabled, 'aria-required': field.required }

  const control = () => {
    if (kind === 'partLine' || kind === 'labourLine') {
      const type = kind === 'partLine' ? 'PART' : 'LABOR'
      const options = lines
        .filter((line) => line.lineType === type)
        .map((line) => ({ value: line.workshopTaskLineItemId, label: `${line.itemNo} · ${line.description}` }))
      return <ChoiceSelect id={id} value={value} options={options} disabled={disabled} required={field.required} onChange={onChange} />
    }
    if (field.codes?.length) {
      const options = field.codes.map((code) => ({ value: code, label: code }))
      return <ChoiceSelect id={id} value={value} options={options} disabled={disabled} required={field.required} onChange={onChange} />
    }
    if (kind === 'date') {
      return <DateField id={id} value={value} disabled={disabled} onChange={onChange} />
    }
    const numeric = kind === 'int' || kind === 'decimal'
    return (
      <Input
        {...shared}
        className="min-h-11"
        value={value}
        placeholder={known}
        maxLength={field.maxLength}
        inputMode={numeric ? 'decimal' : undefined}
        onChange={(event) =>
          onChange(numeric ? cleanNumber(event.target.value, kind === 'decimal') : event.target.value)
        }
      />
    )
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={field.required ? REQUIRED_LABEL_CLASS : undefined}>
        {fieldName(field.key)}
      </Label>
      {control()}
    </div>
  )
}
