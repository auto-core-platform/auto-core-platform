import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import type { VehicleSoldSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { CapabilityGate } from '@/components/CapabilityGate'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { useActionAccess } from '@/features/actions/use-action-access'
import { VehiclePhotoPanel } from '@/features/vehicle-stock/photos/VehiclePhotoPanel'
import { formatCurrency, formatDate } from '@/lib/format'
import { NovaStatusPanel } from './NovaStatusPanel'
import { StockDetailHeader, type StockDetailHeaderProps } from './stock-detail-header'
import { StockLedgerPanel } from './stock-detail-panels'
import { Figure, KindLabel, StockOriginPanel } from './stock-key-figures'

const VIENNA = 'Europe/Vienna'
const LINK_CLASS = 'min-h-11 min-w-11 inline-flex items-center underline underline-offset-2'

function SoldNotice({ vehicleId, sale }: { vehicleId: string; sale: VehicleSoldSale }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const links = [
    {
      permission: 'vehicle_sale.read',
      to: `/vehicle-stock/sales/${sale.id}`,
      label: t('stockDetail.sold.sale', { number: sale.sale_number }),
    },
    {
      permission: 'invoice.read',
      to: `/sales/invoices/${sale.invoice.id}`,
      label: t('stockDetail.sold.invoice', { number: sale.invoice.invoice_number ?? '' }),
    },
    { permission: 'vehicle.read', to: `/vehicles/${vehicleId}`, label: t('stockDetail.sold.vehicleFile') },
  ] as const
  return (
    <div className="rounded-lg border p-4" data-testid="stock-sold-notice">
      <p className="font-medium break-words">
        {t('stockDetail.sold.line', {
          date: formatDate(sale.sold_on, { timeZone: VIENNA }),
          name: sale.buyer_name ?? '–',
        })}
      </p>
      <div className="flex flex-wrap gap-x-4">
        {links.map((link) =>
          can(access, link.permission) ? (
            <Link key={link.to} to={link.to} className={LINK_CLASS}>
              {link.label}
            </Link>
          ) : null,
        )}
      </div>
    </div>
  )
}

/** What stays of the key figures after the sale: price, days until the sale and, with the permission, cost and profit. */
function SoldKeyFigures({ vehicle, sale }: { vehicle: VehicleStockDetail; sale: VehicleSoldSale }) {
  const { t } = useTranslation('vehicleStock')
  const money = (value: string | null | undefined) => (value != null ? formatCurrency(value) : '–')
  return (
    <section aria-labelledby="stock-key-figures" className="rounded-lg border p-4 space-y-3">
      <h2 id="stock-key-figures" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t('stockDetail.keyFigures')}
      </h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Figure label={t('stockDetail.price')} testId="stock-figure-price">
          {money(sale.sale_price)}
        </Figure>
        <Figure label={t('stockDetail.standDays')} testId="stock-figure-days">
          {sale.days_to_sell != null ? (
            <>
              {t('stockDetail.standDaysValue', { count: sale.days_to_sell })}
              <span className="block text-xs font-normal text-muted-foreground">{t('stockDetail.sold.untilSale')}</span>
            </>
          ) : (
            '–'
          )}
        </Figure>
        {sale.cost_basis_snapshot !== undefined && (
          <>
            <Figure label={t('stockDetail.costBasis')} testId="stock-figure-cost">
              {money(sale.cost_basis_snapshot)}
            </Figure>
            <Figure label={t('stockDetail.sold.grossProfit')} testId="stock-figure-margin">
              {money(sale.gross_margin_eur)}
            </Figure>
          </>
        )}
        <Figure label={t('stockDetail.plate')} testId="stock-figure-plate">
          {vehicle.plate || t('stockDetail.noPlate')}
        </Figure>
        <Figure label={t('stockDetail.kind')} testId="stock-figure-kind">
          <KindLabel role={vehicle.inventory_role} />
        </Figure>
      </div>
    </section>
  )
}

/**
 * AUT-3598: a sold car. No stock action, reservation, arrival check or inline edit: the API refuses them once the
 * car is a customer car. Its data lives in the vehicle record, linked at the top.
 */
export function SoldStockDetail({
  vehicle,
  sale,
  back,
  runContext,
}: StockDetailHeaderProps & { sale: VehicleSoldSale }) {
  return (
    <div className="space-y-6">
      <StockDetailHeader vehicle={vehicle} back={back} runContext={runContext} status="SOLD" />
      <SoldNotice vehicleId={vehicle.id} sale={sale} />
      <VehicleNoticeBanner vehicleId={vehicle.id} />
      <SoldKeyFigures vehicle={vehicle} sale={sale} />
      <VehiclePhotoPanel vehicleId={vehicle.id} entity="vehicle_stock" />
      <div className="grid gap-6 md:grid-cols-2">
        <StockOriginPanel purchases={vehicle.purchases} />
        <div className="min-w-0 space-y-6">
          <CapabilityGate capability="nova">
            <NovaStatusPanel vehicleId={vehicle.id} />
          </CapabilityGate>
          <StockLedgerPanel vehicleId={vehicle.id} vehicle={vehicle} />
        </div>
      </div>
    </div>
  )
}
