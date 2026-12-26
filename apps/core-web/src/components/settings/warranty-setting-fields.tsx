import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useWarrantyFieldName } from '@/components/warranty/use-field-name'
import { WARRANTY_FIELD_KEYS, WARRANTY_FIELD_KINDS } from '@/components/warranty/warranty-field-meta'
import { moveField, type DraftField } from './warranty-setting-draft'

type Props = { fields: DraftField[]; onChange: (fields: DraftField[]) => void }

/** The claim fields of a brand in the order of its portal. */
export function WarrantySettingFields({ fields, onChange }: Props) {
  const { t } = useTranslation('settings')
  const fieldName = useWarrantyFieldName()
  const unused = WARRANTY_FIELD_KEYS.filter((key) => !fields.some((field) => field.key === key))
  const patch = (index: number, next: Partial<DraftField>) =>
    onChange(fields.map((field, at) => (at === index ? { ...field, ...next } : field)))

  const iconButton = (label: string, icon: React.ReactNode, disabled: boolean, run: () => void) => (
    <Button type="button" variant="ghost" size="icon" className="h-11 w-11" aria-label={label} disabled={disabled} onClick={run}>
      {icon}
    </Button>
  )

  return (
    <div className="space-y-3">
      <Label htmlFor="warranty-setting-add">{t('finance.warranty.fields')}</Label>
      <ol className="space-y-2">
        {fields.map((field, index) => {
          const name = fieldName(field.key)
          const kind = WARRANTY_FIELD_KINDS[field.key]
          return (
            <li key={field.key} className="space-y-2 rounded-md border p-2">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 break-words text-sm font-medium">{name}</span>
                {iconButton(t('finance.warranty.up', { name }), <ArrowUp className="h-4 w-4" />, index === 0, () =>
                  onChange(moveField(fields, index, -1)),
                )}
                {iconButton(t('finance.warranty.down', { name }), <ArrowDown className="h-4 w-4" />, index === fields.length - 1, () =>
                  onChange(moveField(fields, index, 1)),
                )}
                {iconButton(t('finance.warranty.removeField', { name }), <X className="h-4 w-4" />, false, () =>
                  onChange(fields.filter((entry) => entry.key !== field.key)),
                )}
              </div>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox
                  checked={field.required}
                  aria-label={t('finance.warranty.requiredField', { name })}
                  onCheckedChange={(checked) => patch(index, { required: checked === true })}
                />
                {t('finance.warranty.required')}
              </label>
              {(kind === 'text' || kind === 'prefilled') && (
                <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
                  <Input
                    className="min-h-11"
                    inputMode="numeric"
                    value={field.maxLength}
                    aria-label={t('finance.warranty.maxLengthField', { name })}
                    placeholder={t('finance.warranty.maxLength')}
                    onChange={(event) => patch(index, { maxLength: event.target.value.replace(/\D/g, '') })}
                  />
                  <Input
                    className="min-h-11"
                    value={field.codes}
                    aria-label={t('finance.warranty.codesField', { name })}
                    placeholder={t('finance.warranty.codes')}
                    onChange={(event) => patch(index, { codes: event.target.value })}
                  />
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <Select
        value=""
        onValueChange={(key) =>
          onChange([...fields, { key: key as DraftField['key'], required: false, maxLength: '', codes: '' }])
        }
      >
        <SelectTrigger id="warranty-setting-add" className="min-h-11">
          <SelectValue placeholder={t('finance.warranty.addField')} />
        </SelectTrigger>
        <SelectContent>
          {unused.map((key) => (
            <SelectItem key={key} value={key}>
              {fieldName(key)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
