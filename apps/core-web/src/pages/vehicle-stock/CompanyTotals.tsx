import { useTranslation } from 'react-i18next'
import type { VehicleStockAgeReportResponse, VehicleStockMarginReportResponse } from '@/api/vehicle-stock'
import { Card, CardContent } from '@/components/ui/card'
import { formatCurrency } from '@/lib/format'

type Figure = [label: string, value: string | number]

/** One line per company under the report total; nothing unless the report has several (AUT-3623). */
function CompanyLines({ companies }: { companies: { id: string; name: string; figures: Figure[] }[] }) {
  const { t } = useTranslation('vehicleStock')
  if (companies.length < 2) return null
  return (
    <Card><CardContent className="py-4 text-sm">
      <ul aria-label={t('reports.companyTotals')} className="space-y-3">
        {companies.map((company) => (
          <li key={company.id} className="flex flex-wrap gap-x-6 gap-y-1">
            <span className="basis-full font-semibold break-words">{company.name}</span>
            {company.figures.map(([label, value]) => (
              <span key={label}>{label}: <strong>{value}</strong></span>
            ))}
          </li>
        ))}
      </ul>
    </CardContent></Card>
  )
}

export function AgeCompanyTotals({ totals, showCost }: {
  totals: VehicleStockAgeReportResponse['summary']['by_company']
  showCost: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const companies = (totals ?? []).map((company) => ({
    id: company.legal_entity_id,
    name: company.name,
    figures: [
      [t('reports.ageTotals.vehicles'), company.count],
      ...(showCost ? [[t('reports.ageTotals.stockValue'), formatCurrency(company.cost_basis)]] : []),
      [t('reports.ageTotals.over90'), company.over_90_count],
    ] as Figure[],
  }))
  return <CompanyLines companies={companies} />
}

export function MarginCompanyTotals({ totals }: { totals: VehicleStockMarginReportResponse['totals']['by_company'] }) {
  const { t } = useTranslation('vehicleStock')
  const companies = (totals ?? []).map((company) => ({
    id: company.legal_entity_id,
    name: company.name,
    figures: [
      [t('reports.marginTotals.sales'), company.count],
      [t('reports.marginTotals.netRevenue'), formatCurrency(company.sale_price_total)],
      [t('reports.marginTable.costBasis'), formatCurrency(company.cost_basis_total)],
      [t('reports.marginTotals.grossTotal', { known: company.gross_margin_known_count, total: company.count }), formatCurrency(company.gross_margin_total)],
    ] as Figure[],
  }))
  return <CompanyLines companies={companies} />
}
