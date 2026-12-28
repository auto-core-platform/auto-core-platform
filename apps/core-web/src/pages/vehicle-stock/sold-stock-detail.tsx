import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import type { VehicleSoldSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { CapabilityGate } from '@/components/CapabilityGate'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { useActionAccess } from '@/features/actions/use-action-access'
import { VehiclePhotoPanel } from '@/features/vehicle-stock/photos/VehiclePhotoPanel'
import { useLocalizedCopy, VEHICLE_REGULATORY_FIELDS } from '@/components/vehicles/vehicle-regulatory-copy'
import { formatCurrency, formatDate, formatOdometerKm } from '@/lib/format'
import { NovaStatusPanel } from './NovaStatusPanel'
import { OpenSaleDrafts } from './open-sale-drafts'
import { StockDetailHeader, type StockDetailHeaderProps } from './stock-detail-header'
import { StockLedgerPanel } from './stock-detail-panels'
import { TestDrivePanel } from './test-drive/TestDrivePanel'
import { Figure, KeyFiguresSection, PlateAndKindFigures, StockOriginPanel } from './stock-key-figures'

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
    <KeyFiguresSection>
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
      <PlateAndKindFigures vehicle={vehicle} />
    </KeyFiguresSection>
  )
}

/** The values only the stock page holds (the vehicle record does not show them), read-only after the sale. */
function SoldVehicleData({ vehicle }: { vehicle: VehicleStockDetail }) {
  const { t } = useTranslation('vehicleStock')
  const localized = useLocalizedCopy()
  const missing = t('placeholders.missing', { ns: 'common' })
  return (
    <div className="rounded-lg border p-4 space-y-3" data-testid="stock-sold-data">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('stockDetail.details')}</h2>
      <div className="grid grid-cols-2 gap-4">
        <Figure label={t('stockDetail.mileage')} testId="stock-data-mileage">
          {vehicle.mileage != null ? formatOdometerKm(vehicle.mileage) : missing}
        </Figure>
        <Figure label={t('stockDetail.color')} testId="stock-data-color">
          {vehicle.color || missing}
        </Figure>
        <Figure label={t('stockDetail.keyNumber')} testId="stock-data-key-number">
          {vehicle.key_number || missing}
        </Figure>
        <Figure label={localized(VEHICLE_REGULATORY_FIELDS.registrationCertificate)} testId="stock-data-certificate">
          {vehicle.registration_certificate_no || missing}
        </Figure>
      </div>
    </div>
  )
}

/**
 * AUT-3598: a sold car. No stock action, reservation, arrival check or inline edit: the API refuses them once the
 * car is a customer car. Regulatory data is in the vehicle record, linked at the top.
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
      {/* A draft the sale could not close (money or a received trade-in on it) stays findable (AUT-3581). */}
      <OpenSaleDrafts vehicle={vehicle} />
      <VehicleNoticeBanner vehicleId={vehicle.id} />
      <SoldKeyFigures vehicle={vehicle} sale={sale} />
      <VehiclePhotoPanel vehicleId={vehicle.id} entity="vehicle_stock" />
      <div className="grid gap-6 md:grid-cols-2">
        <div className="min-w-0 space-y-6">
          <SoldVehicleData vehicle={vehicle} />
          <TestDrivePanel vehicleId={vehicle.id} />
          <StockOriginPanel purchases={vehicle.purchases} />
        </div>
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
