import { useTranslation } from 'react-i18next'

import { formatNumber } from '@/lib/format'

import { formatImportColumn } from './import-columns'
import type { ImportNumberQuestion, ImportNumberReading } from './import-number-format-question'

export type DataImportNumberFormatProps = {
  question: ImportNumberQuestion & { reading: ImportNumberReading | null }
  onChoose: (reading: ImportNumberReading) => void
}

/** "1.200: gemeint 1200 oder 1,20?" The answer counts for the whole file. */
export function DataImportNumberFormat({ question, onChoose }: DataImportNumberFormatProps) {
  const { t } = useTranslation(['settings', 'common'])
  const digits = question.value.replace('.', '')
  const choices: { reading: ImportNumberReading; label: string }[] = [
    // Ungrouped on purpose: a German "1.200" would repeat the doubt.
    { reading: 'thousands', label: String(Number(digits)) },
    {
      reading: 'decimal',
      label: formatNumber(question.value, { minimumFractionDigits: 2, maximumFractionDigits: 3 }),
    },
  ]

  return (
    <fieldset
      className="max-w-md space-y-1 rounded-md border border-destructive p-3"
      data-testid="import-number-format"
    >
      <legend className="px-1 text-sm font-medium" role="alert">
        {t('dataImport.numberFormat.question', {
          value: question.value,
          first: choices[0].label,
          second: choices[1].label,
        })}
      </legend>
      <p className="text-xs text-muted-foreground">
        {t('dataImport.numberFormat.scope', {
          column: formatImportColumn(question.column, t),
        })}
      </p>
      {choices.map((choice) => (
        <label key={choice.reading} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input
            type="radio"
            name="import-number-reading"
            className="h-4 w-4 accent-primary"
            checked={question.reading === choice.reading}
            onChange={() => onChoose(choice.reading)}
          />
          {choice.label}
        </label>
      ))}
    </fieldset>
  )
}
