import { useTranslation } from 'react-i18next'
import type { InventoryCount } from '@/api/inventory-counts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { counterProgress } from './inventory-count-logic'

/** Overall progress plus one row per counter. The blind-count hint sits here, once per section. */
export function InventoryCountProgress({ count }: { count: InventoryCount }) {
  const { t } = useTranslation('inventory')
  const counters = counterProgress(count)
  return (
    <Card>
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('inventoryCounts.detail.progress')}</CardTitle>
        {count.blindCount ? (
          <InfoHint label={t('inventoryCounts.detail.blindHintLabel')}>{t('inventoryCounts.detail.blindHint')}</InfoHint>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p data-testid="inventory-count-progress">
          {t('inventoryCounts.progress', { counted: count.countedLineCount, total: count.lineCount })}
        </p>
        {counters.length === 0 ? (
          <p className="text-muted-foreground">{t('inventoryCounts.detail.noCounters')}</p>
        ) : (
          <ul className="space-y-1">
            {counters.map((counter) => (
              <li key={counter.key} className="flex flex-wrap gap-x-3" data-testid="inventory-count-counter">
                <span className="font-medium">{counter.name ?? t('inventoryCounts.detail.unknownCounter')}</span>
                <span className="text-muted-foreground">
                  {`${t('inventoryCounts.detail.counterLines', { count: counter.lineCount })}, ${t('inventoryCounts.detail.counterEntries', { count: counter.entryCount })}`}
                </span>
                {counter.finished ? <span className="text-success">{t('inventoryCounts.detail.counterFinished')}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
