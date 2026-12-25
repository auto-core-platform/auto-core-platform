import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import { stripLeadingNoBrand } from '@/lib/part-line-text'

/** AUT-4066: lines at € 0,00, named before the invoice goes out. Free of charge stays possible. */
export function UnpricedLinesNote({ lines, testId }: { lines: Array<{ key: string; description: string }>; testId: string }) {
  const { t } = useTranslation('workshop')
  if (lines.length === 0) return null
  return (
    <Alert role='status' data-testid={testId}>
      <p className='font-medium text-warning'>{t('checkoutSummary.unpricedLines', { count: lines.length })}</p>
      <ul className='list-inside list-disc break-words'>
        {lines.map((line) => (
          <li key={line.key}>{stripLeadingNoBrand(line.description)}</li>
        ))}
      </ul>
    </Alert>
  )
}
