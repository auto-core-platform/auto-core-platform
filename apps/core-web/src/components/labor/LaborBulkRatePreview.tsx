import { useTranslation } from 'react-i18next'

import type { BulkLaborRateResult } from '@/api/labor'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/format'
import { toggleRate } from './bulk-rate-form'

/** Old and new rates with their counts; ticking a rate takes it into the change. */
export function LaborBulkRatePreview({ preview, onSelect }: { preview: BulkLaborRateResult; onSelect: (rates: number[]) => void }) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-1 text-sm" data-testid="labor-bulk-preview" aria-live="polite">
      <p>{t('labor.workValues.bulk.preview', { count: preview.count, changed: preview.changedCount })}</p>
      {preview.skippedFixedPriceCount > 0 ? (
        <p className="text-muted-foreground">{t('labor.workValues.bulk.skippedFixed', { count: preview.skippedFixedPriceCount })}</p>
      ) : null}
      {preview.plannedCount > 0 ? <p>{t('labor.workValues.bulk.replacedPlans', { count: preview.plannedCount })}</p> : null}
      <ul aria-label={t('labor.workValues.bulk.rates')} className="divide-y">
        {preview.groups.map((group) => {
          const id = `labor-bulk-rate-${group.oldRate}`
          const from = formatCurrency(group.oldRate)
          return (
            <li key={group.oldRate} className="flex min-h-11 items-center gap-3">
              <Checkbox id={id} checked={group.selected} onCheckedChange={() => onSelect(toggleRate(preview.groups, group.oldRate))} />
              <Label htmlFor={id} className="flex min-h-11 flex-1 flex-wrap items-center justify-between gap-x-3">
                <span>
                  {group.selected
                    ? t('labor.workValues.bulk.rateChange', { from, to: formatCurrency(group.newRate) })
                    : t('labor.workValues.bulk.rateKept', { from })}
                </span>
                <span className="font-normal text-muted-foreground">
                  {[
                    group.operationCount > 0 ? t('labor.workValues.bulk.values', { count: group.operationCount }) : '',
                    group.categoryCount > 0 ? t('labor.workValues.bulk.categories', { count: group.categoryCount }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </Label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
