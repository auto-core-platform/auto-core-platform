import { useTranslation } from 'react-i18next'

import type { ImportJob } from '@/api/imports'
import { formatCurrency, formatNumber } from '@/lib/format'

type Role = 'USED' | 'NEW' | 'DEMO'
type Basis = 'PRIVATE_SELLER' | 'VAT_SHOWN' | 'DEALER_MARGIN' | 'EXEMPT_NO_VAT' | 'EU_TAX_FREE'

/** Number and value of the planned cars by kind and tax scheme, to compare with the old system. */
export function DataImportVehicleStockTotals({ job }: { job: ImportJob }) {
  const { t } = useTranslation(['settings', 'common'])
  const totals = job.totals.vehicle_stock
  if (!totals || totals.groups.length === 0) return null
  return (
    <section className="space-y-2 rounded-md border p-3 text-sm" data-testid="vehicle-stock-totals">
      <h4 className="font-medium">{t('dataImport.dryRun.vehicleStock.title')}</h4>
      <ul className="divide-y">
        {totals.groups.map((group) => (
          <li
            key={`${group.site_code}|${group.inventory_role}|${group.tax_basis}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
          >
            <span className="font-medium">
              {group.site_code} · {t(`dataImport.dryRun.vehicleStock.roles.${group.inventory_role as Role}`)} ·{' '}
              {t(`dataImport.dryRun.vehicleStock.bases.${group.tax_basis as Basis}`)}
            </span>
            <span className="text-muted-foreground">
              {t('dataImport.dryRun.vehicleStock.count', { count: group.count })}
              {' · '}
              {t('dataImport.dryRun.vehicleStock.purchase', { value: formatCurrency(Number(group.purchase_price)) })}
              {' · '}
              {t('dataImport.dryRun.vehicleStock.net', { value: formatCurrency(Number(group.net_value)) })}
              {group.without_price > 0
                ? ` · ${t('dataImport.dryRun.vehicleStock.withoutPrice', { value: formatNumber(group.without_price) })}`
                : ''}
            </span>
          </li>
        ))}
      </ul>
      {totals.ended_parties ? (
        <p>{t('dataImport.dryRun.vehicleStock.endedParties', { count: totals.ended_parties })}</p>
      ) : null}
      {totals.cars_without_price.length > 0 ? (
        <div className="space-y-1">
          <p className="font-medium text-warning">{t('dataImport.dryRun.vehicleStock.checkCars')}</p>
          <ul className="space-y-1">
            {totals.cars_without_price.map((car) => (
              <li key={car.external_id} className="break-all">
                {t('dataImport.dryRun.vehicleStock.car', {
                  id: car.external_id,
                  vin: car.vin ?? '–',
                  days: formatNumber(car.days_in_stock),
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
