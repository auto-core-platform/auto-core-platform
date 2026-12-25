import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'

/** Preview block: IG/§ 13b bills that export with the assumed 19 % key, and how to correct a 7 % bill. */
export function AssumedTaxRateNotice({ billNumbers }: { billNumbers?: readonly string[] }) {
  const { t } = useTranslation('settings')
  if (!billNumbers?.length) return null
  return (
    <Alert data-testid="accounting-export-assumed-tax-rate">
      <AlertDescription>
        {t('accountingExport.preview.assumedTaxRate', {
          count: billNumbers.length,
          numbers: billNumbers.join(', '),
        })}
      </AlertDescription>
    </Alert>
  )
}
