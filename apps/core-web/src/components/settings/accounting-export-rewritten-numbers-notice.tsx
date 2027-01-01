import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'

/** Preview block: supplier numbers the file cannot carry as printed, each with the number in the file (AUT-4884). */
export function RewrittenNumbersNotice({
  numbers,
}: {
  numbers?: readonly { number: string; numberInFile: string }[]
}) {
  const { t } = useTranslation('settings')
  if (!numbers?.length) return null
  return (
    <Alert data-testid="accounting-export-rewritten-numbers">
      <AlertDescription className="break-words">
        {t('accountingExport.preview.rewrittenNumbers', {
          count: numbers.length,
          numbers: numbers.map(({ number, numberInFile }) => `${number} → ${numberInFile}`).join(', '),
          interpolation: { escapeValue: false },
        })}
      </AlertDescription>
    </Alert>
  )
}
