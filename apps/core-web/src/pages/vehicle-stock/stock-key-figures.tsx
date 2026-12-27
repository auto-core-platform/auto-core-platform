import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useVehicleListing } from '@/api/vehicle-listing'
import { ListingPriceHistory } from '@/features/vehicle-stock/listing/ListingPriceHistory'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { formatCurrency, formatDate, formatLocalDateInZone } from '@/lib/format'
import { PickerlFigure } from './VehiclePickerlStatus'

const VIENNA = 'Europe/Vienna'
const DAY_MS = 86_400_000

/** Calendar days between two Vienna days (received day → today), never negative. */
export function stockDays(receivedAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!receivedAt) return null
  const received = new Date(receivedAt)
  if (Number.isNaN(received.getTime())) return null
  const day = (date: Date) => Date.parse(`${formatLocalDateInZone(date, VIENNA)}T00:00:00Z`)
  return Math.max(0, Math.round((day(now) - day(received)) / DAY_MS))
}

/** The listing API sends the gross price as a decimal string; an unset or invalid price is null. */
export function listingPrice(raw: unknown): number | null {
  if (raw == null || raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

export function stockMargin(price: number | null | undefined, costBasis: string | number | undefined): number | null {
  if (price == null) return null
  const cost = Number(costBasis)
  return Number.isFinite(cost) ? price - cost : null
}

type Purchase = VehicleStockDetail['purchases'][number]

/** The listing API only serves used vehicles with a received purchase; anything else would answer 400/404. */
export function hasListingEligibility(vehicle: Pick<VehicleStockDetail, 'inventory_role' | 'purchases'>): boolean {
  return vehicle.inventory_role === 'USED' && (vehicle.purchases ?? []).some((p) => p.status === 'RECEIVED')
}

/** The booked-in purchase wins; cancelled purchases never count as origin. */
export function originPurchase(purchases: Purchase[] | undefined): Purchase | null {
  const open = (purchases ?? []).filter((p) => p.status !== 'CANCELLED')
  return open.find((p) => p.status === 'RECEIVED') ?? open[0] ?? null
}

function sellerLink(purchase: Purchase): { to: string; label: string } | null {
  if (purchase.vendor) return { to: `/vendors/${purchase.vendor.id}`, label: purchase.vendor.name }
  const c = purchase.customer
  if (!c) return null
  return { to: `/customers/${c.id}`, label: c.company_name || `${c.first_name} ${c.last_name}`.trim() }
}

export function Figure({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <div data-testid={testId} className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium break-words">{children}</div>
    </div>
  )
}

const LINK_CLASS = 'min-h-11 inline-flex items-center underline underline-offset-2 sm:min-h-0'

function KindLabel({ role }: { role: string }) {
  const { t } = useTranslation('vehicleStock')
  switch (role) {
    case 'USED': return <>{t('stockDetail.kindValues.USED')}</>
    case 'NEW': return <>{t('stockDetail.kindValues.NEW')}</>
    case 'DEMO': return <>{t('stockDetail.kindValues.DEMO')}</>
    case 'CUSTOMER': return <>{t('stockDetail.kindValues.CUSTOMER')}</>
    default: return <>{role}</>
  }
}

function PriceValue({ vehicleId, price, eligible, isError, isLoading }: {
  vehicleId: string
  price: number | null
  eligible: boolean
  isError: boolean
  isLoading: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  if (price != null) return <>{formatCurrency(price)}</>
  if (isError) return <>{t('stockDetail.listingLoadFailed')}</>
  if (!eligible || isLoading) return <>–</>
  return (
    <Link to={`/vehicle-stock/${vehicleId}/listing`} className={LINK_CLASS}>
      {t('stockDetail.setPrice')}
    </Link>
  )
}

/** Heading and grid of the key figures, in stock and after the sale. */
export function KeyFiguresSection({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <section aria-labelledby="stock-key-figures" className="rounded-lg border p-4 space-y-3">
      <h2 id="stock-key-figures" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t('stockDetail.keyFigures')}
      </h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{children}</div>
      {footer}
    </section>
  )
}

export function PlateAndKindFigures({ vehicle }: { vehicle: VehicleStockDetail }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <Figure label={t('stockDetail.plate')} testId="stock-figure-plate">
        {vehicle.plate || t('stockDetail.noPlate')}
      </Figure>
      <Figure label={t('stockDetail.kind')} testId="stock-figure-kind">
        <KindLabel role={vehicle.inventory_role} />
      </Figure>
    </>
  )
}

export function StockKeyFigures({ vehicle, vehicleId }: { vehicle: VehicleStockDetail; vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const listingEligible = hasListingEligibility(vehicle)
  const listing = useVehicleListing(vehicleId, listingEligible)
  const price = listingPrice(listing.data?.price_display?.price_gross_eur)
  const margin = stockMargin(price, vehicle.cost_basis)
  const days = stockDays(vehicle.stock_received_at)

  return (
    <KeyFiguresSection footer={listing.data ? <ListingPriceHistory vehicleId={vehicleId} /> : null}>
      <Figure label={t('stockDetail.price')} testId="stock-figure-price">
        <PriceValue vehicleId={vehicleId} price={price} eligible={listingEligible} isError={listing.isError} isLoading={listing.isLoading} />
      </Figure>
      <Figure label={t('stockDetail.standDays')} testId="stock-figure-days">
        {days != null ? (
          <>
            {t('stockDetail.standDaysValue', { count: days })}
            <span className="block text-xs font-normal text-muted-foreground">
              {t('stockDetail.since', { date: formatDate(vehicle.stock_received_at, { timeZone: VIENNA }) })}
            </span>
          </>
        ) : (
          t('stockDetail.noReceivedAt')
        )}
      </Figure>
      {vehicle.cost_basis != null && (
        <>
          <Figure label={t('stockDetail.costBasis')} testId="stock-figure-cost">
            {formatCurrency(vehicle.cost_basis)}
          </Figure>
          <Figure label={t('stockDetail.margin')} testId="stock-figure-margin">
            {margin != null ? formatCurrency(margin) : '–'}
          </Figure>
        </>
      )}
      <Figure label={t('stockDetail.location')} testId="stock-figure-location">
        {vehicle.location?.name ?? t('stockDetail.noLocation')}
      </Figure>
      <PlateAndKindFigures vehicle={vehicle} />
      <PickerlFigure due={vehicle.pickerl_due} />
    </KeyFiguresSection>
  )
}

export function StockOriginPanel({ purchases }: { purchases: Purchase[] | undefined }) {
  const { t } = useTranslation('vehicleStock')
  const purchase = originPurchase(purchases)
  const seller = purchase ? sellerLink(purchase) : null

  return (
    <div className="rounded-lg border p-4 space-y-3" data-testid="stock-origin">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('stockDetail.origin')}</h2>
      {purchase ? (
        <div className="grid grid-cols-2 gap-4">
          <Figure label={t('stockDetail.purchaseDoc')} testId="stock-origin-purchase">
            <Link to={`/vehicle-stock/purchases/${purchase.id}`} className={LINK_CLASS}>
              {purchase.purchase_number}
            </Link>
          </Figure>
          <Figure label={t('stockDetail.seller')} testId="stock-origin-seller">
            {seller ? (
              <Link to={seller.to} className={LINK_CLASS}>
                {seller.label}
              </Link>
            ) : (
              '–'
            )}
          </Figure>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('stockDetail.noOrigin')}</p>
      )}
    </div>
  )
}
