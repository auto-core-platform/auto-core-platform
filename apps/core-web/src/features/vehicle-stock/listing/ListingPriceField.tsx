import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { VehicleListingExportFieldIssue, VehicleListingPriceWarning } from '@/api/vehicle-listing'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/format'
import { ListingFieldErrors } from './ListingFieldErrors'
import { ListingPriceHistory } from './ListingPriceHistory'
import { parseListingGrossPrice } from './listing-price'
import { useListingPriceCommit } from './use-listing-price-commit'

type Props = {
  vehicleId: string
  value: string
  savedPrice: unknown
  issues: VehicleListingExportFieldIssue[]
  onCommit: (price: string) => void
  /** Told while the typed price is not yet part of the draft. */
  onPendingChange: (pending: boolean) => void
}

export function ListingPriceField({ vehicleId, value, savedPrice, issues, onCommit, onPendingChange }: Props) {
  const { t } = useTranslation('vehicleStock')
  const price = useListingPriceCommit({ vehicleId, value, savedPrice, onCommit })

  React.useEffect(() => {
    onPendingChange(price.pending)
  })

  const reason = (warning: VehicleListingPriceWarning) => {
    if (warning === 'BELOW_COST') return t('listing.price.belowCost')
    if (warning === 'BELOW_FLOOR') return t('listing.price.belowFloor')
    const next = parseListingGrossPrice(price.asked?.price ?? '').value
    return t('listing.price.largeChange', {
      from: formatCurrency(Number(savedPrice)),
      to: formatCurrency(next),
    })
  }

  return (
    <div>
      <Label htmlFor="listing-price">{t('listing.fields.priceGross')}</Label>
      <Input
        id="listing-price"
        inputMode="decimal"
        className="mt-1"
        value={price.text}
        onChange={(event) => price.setText(event.target.value)}
        onBlur={price.commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') price.commit()
        }}
        aria-invalid={!price.valid}
      />
      {!price.valid ? (
        <p className="mt-1 text-xs text-destructive">{t('listing.errors.invalidPrice')}</p>
      ) : null}
      <ListingFieldErrors issues={issues} field="price_gross_eur" />
      <ListingPriceHistory vehicleId={vehicleId} />
      <AlertDialog open={price.asked !== null} onOpenChange={(open) => (open ? undefined : price.revert())}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('listing.price.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <ul>
                {price.asked?.warnings.map((warning) => <li key={warning}>{reason(warning)}</li>)}
              </ul>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-11">{t('listing.price.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="max-sm:min-h-11" onClick={price.confirm}>
              {t('listing.price.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
