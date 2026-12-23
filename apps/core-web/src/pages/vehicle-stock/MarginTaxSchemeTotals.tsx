import { useTranslation } from 'react-i18next'
import { Card, CardContent } from '@/components/ui/card'
import type { VehicleStockMarginReportResponse } from '@/api/vehicle-stock'

type SchemeTotals = VehicleStockMarginReportResponse['totals']['by_tax_scheme']

/** AUT-3579: margin-scheme and standard-VAT sales of the period, listed separately. */
export function MarginTaxSchemeTotals({
  schemes,
  formatMoney,
}: {
  schemes: SchemeTotals | undefined
  formatMoney: (value: string | null) => string
}) {
  const { t } = useTranslation('vehicleStock')
  if (!schemes) return null
  const rows = [
    ['margin', schemes.MARGIN],
    ['standard', schemes.STANDARD],
  ] as const
  return (
    <Card><CardContent className="py-4 text-sm">
      <h3 className="mb-2 font-medium">{t('reports.marginTotals.byTaxScheme')}</h3>
      <ul data-testid="margin-tax-scheme-totals" className="divide-y">
        {rows.map(([scheme, totals]) => (
          <li key={scheme} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
            <span className="font-medium">{t(`tax.${scheme}`)}</span>
            <span className="tabular-nums text-muted-foreground">
              {t('seller.totalsLine', {
                count: totals.count,
                margin: formatMoney(totals.gross_margin_total),
                net: formatMoney(totals.sale_price_total),
              })}
            </span>
          </li>
        ))}
      </ul>
    </CardContent></Card>
  )
}
