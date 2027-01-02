import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { parseOptions, type DefinitionForm } from './custom-field-form'

type Props = {
  form: DefinitionForm
  isSelect: boolean
  onChange: (change: Partial<DefinitionForm>) => void
}

/** English texts for invoices in English, and whether the value is printed at all (AUT-4284). */
export function CustomFieldPrintFields({ form, isSelect, onChange }: Props) {
  const { t } = useTranslation('settings')
  const options = isSelect ? [...new Set(parseOptions(form.optionsText))] : []
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="cf-label-en">{t('customFields.dialog.labelEn')}</Label>
        <Input
          id="cf-label-en"
          value={form.labelEn}
          onChange={(event) => onChange({ labelEn: event.target.value })}
          maxLength={60}
        />
      </div>
      {options.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('customFields.dialog.optionsEn')}</legend>
          {options.map((option, index) => (
            <div key={option} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-2 sm:gap-3">
              <Label htmlFor={`cf-option-en-${index}`} className="min-w-0 font-normal wrap-anywhere">
                {option}
              </Label>
              <Input
                id={`cf-option-en-${index}`}
                aria-label={t('customFields.dialog.optionEn', { option })}
                value={form.optionLabelsEn[option] ?? ''}
                onChange={(event) =>
                  onChange({ optionLabelsEn: { ...form.optionLabelsEn, [option]: event.target.value } })
                }
                maxLength={100}
              />
            </div>
          ))}
        </fieldset>
      )}
      <div className="space-y-2">
        <div className="flex min-h-11 items-center gap-2">
          <Checkbox id="cf-print" checked={form.print} onCheckedChange={(checked) => onChange({ print: checked === true })} />
          <Label htmlFor="cf-print" className="font-normal">
            {t('customFields.dialog.print')}
          </Label>
        </div>
        {form.print && form.personalData && (
          <div
            className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-2.5 text-xs text-foreground"
            data-testid="cf-print-retention"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span>{t('customFields.dialog.printRetention')}</span>
          </div>
        )}
      </div>
    </>
  )
}
