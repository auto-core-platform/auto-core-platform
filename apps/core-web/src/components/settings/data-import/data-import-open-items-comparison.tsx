import { useTranslation } from 'react-i18next'

import type { ImportJob } from '@/api/imports'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatCurrency, formatIsoDateOnlyLocalized, formatNumber } from '@/lib/format'

import { openItemsComparison, type OpenItemsComparison } from './import-open-items-comparison'

function Warnings({ comparison }: { comparison: OpenItemsComparison }) {
  const { t } = useTranslation('settings')
  return (
    <>
      {comparison.large_drop ? (
        <p className="font-medium">{t('dataImport.openItems.largeDrop')}</p>
      ) : null}
      {comparison.source_changed ? (
        <p className="break-words font-medium">
          {t('dataImport.openItems.sourceChanged', {
            sources: comparison.current_sources.join(', '),
          })}
        </p>
      ) : null}
    </>
  )
}

/** Dry-run report of an open items file: what the current snapshot becomes. */
export function DataImportOpenItemsComparison({ job }: { job: ImportJob }) {
  const { t, i18n } = useTranslation('settings')
  const comparison = openItemsComparison(job)
  if (!comparison) return null
  const side = (count: number, total: string) => ({
    count,
    value: formatNumber(count),
    sum: formatCurrency(total),
  })
  return (
    <Alert
      variant={comparison.large_drop || comparison.source_changed ? 'destructive' : 'default'}
      data-testid="open-items-comparison"
    >
      <AlertTitle as="h5">{t('dataImport.openItems.title')}</AlertTitle>
      <AlertDescription className="space-y-1">
        <p>
          {t('dataImport.openItems.before', {
            ...side(comparison.current_count, comparison.current_sum),
            date: formatIsoDateOnlyLocalized(comparison.current_as_of, i18n.language),
          })}
        </p>
        <p>
          {t('dataImport.openItems.after', side(comparison.incoming_count, comparison.incoming_sum))}
        </p>
        <p>
          {t('dataImport.openItems.delta', {
            removed: formatNumber(comparison.removed),
            added: formatNumber(comparison.added),
            changed: formatNumber(comparison.changed),
          })}
        </p>
        <Warnings comparison={comparison} />
      </AlertDescription>
    </Alert>
  )
}
