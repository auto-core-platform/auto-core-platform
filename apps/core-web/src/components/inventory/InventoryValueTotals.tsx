import { useTranslation } from 'react-i18next'
import type { InventoryValueReport } from '@/api/inventory-value'
import { formatCurrency, formatQuantityLocalized } from '@/lib/format/display'

function TotalLine({ label, value, testId, strong }: { label: string; value: string; testId: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'font-semibold' : ''}`} data-testid={testId}>
      <dt className='min-w-0'>{label}</dt>
      <dd className='shrink-0 tabular-nums'>{formatCurrency(value)}</dd>
    </div>
  )
}

export function InventoryValueTotals({ report }: { report: InventoryValueReport }) {
  const { t, i18n } = useTranslation('inventory')
  const late = report.lateCountDifferences
  return (
    <div className='space-y-2 rounded-lg border p-4'>
      <dl className='space-y-1'>
        <TotalLine
          label={late ? t('value.totalWithoutLate') : t('value.total')}
          value={report.totalValue}
          testId='inventory-value-total'
          strong={!late}
        />
        {late ? (
          <>
            <TotalLine
              label={`${t('value.late')} (${t('value.lateQuantity', { quantity: formatQuantityLocalized(late.quantity, i18n.language) })})`}
              value={late.value}
              testId='inventory-value-late'
            />
            <TotalLine label={t('value.totalWithLate')} value={report.totalValueWithLate} testId='inventory-value-total-late' strong />
          </>
        ) : null}
      </dl>
      {report.unvaluedCount > 0 ? (
        <p className='text-sm text-muted-foreground'>{t('value.unvalued', { count: report.unvaluedCount })}</p>
      ) : null}
      {late && late.unvaluedCount > 0 ? (
        <p className='text-sm text-muted-foreground'>{t('value.lateUnvalued', { count: late.unvaluedCount })}</p>
      ) : null}
    </div>
  )
}
