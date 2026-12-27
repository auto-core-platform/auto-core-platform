import { useTranslation } from 'react-i18next'
import { useVehicleListingPriceHistory } from '@/api/vehicle-listing'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'

/** Since when the car has its price, who set it, and the earlier changes (AUT-3594). */
export function ListingPriceHistory({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const { data: changes, isError } = useVehicleListingPriceHistory(vehicleId)

  if (isError) {
    return <p className="text-xs text-destructive">{t('listing.price.historyFailed')}</p>
  }
  const latest = changes?.[0]
  if (!latest) return null

  const name = (value: unknown) => (typeof value === 'string' ? value : t('listing.price.unknownUser'))
  const price = (value: unknown) =>
    typeof value === 'string' ? formatCurrency(value) : t('listing.price.noPrice')

  return (
    <div className="text-xs text-muted-foreground" data-testid="listing-price-history">
      <p>
        {t('listing.price.lastChanged', {
          date: formatDate(latest.changed_at, { timeZone: 'Europe/Vienna' }),
          name: name(latest.changed_by_name),
        })}
      </p>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-2">
          {t('listing.price.history')}
        </summary>
        <ul className="space-y-2">
          {changes.map((change) => (
            <li key={change.changed_at}>
              <p className="font-medium text-foreground">
                {price(change.old_price_gross_eur)} → {price(change.new_price_gross_eur)}
              </p>
              <p>
                {formatDateTime(change.changed_at, { timeZone: 'Europe/Vienna' })} · {name(change.changed_by_name)}
              </p>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}
