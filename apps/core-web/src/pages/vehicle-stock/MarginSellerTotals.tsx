import { useTranslation } from 'react-i18next'
import { Card, CardContent } from '@/components/ui/card'
import type { VehicleStockMarginReportResponse } from '@/api/vehicle-stock'

type SellerTotals = VehicleStockMarginReportResponse['totals']['by_seller']

/** Count, net proceeds and gross margin per salesperson for the whole period (not just the visible page). */
export function MarginSellerTotals({ sellers, formatMoney }: { sellers: SellerTotals | undefined; formatMoney: (value: string | null) => string }) {
  const { t } = useTranslation('vehicleStock')
  if (!sellers || sellers.length === 0) return null
  return (
    <Card><CardContent className="py-4 text-sm">
      <h3 className="mb-2 font-medium">{t('seller.totalsTitle')}</h3>
      <ul data-testid="margin-seller-totals" className="divide-y">
        {sellers.map((seller) => (
          <li key={seller.seller_employee_id ?? 'none'} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
            <span className="font-medium">{seller.seller_name ?? t('seller.none')}</span>
            <span className="tabular-nums text-muted-foreground">
              {t('seller.totalsLine', { count: seller.count, margin: formatMoney(seller.gross_margin_total), net: formatMoney(seller.sale_price_total) })}
            </span>
          </li>
        ))}
      </ul>
    </CardContent></Card>
  )
}
