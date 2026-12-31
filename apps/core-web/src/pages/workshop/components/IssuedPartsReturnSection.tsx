import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import type { CancelWorkshopOrderPreviewIssuedItem } from '@/api/workshop'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { PartReturnRow } from './StagedPartsReturnSection'

/** The issued parts of an order with a bin or `STAYS_ISSUED` per reservation. */
export interface IssuedPartsReturn {
  parts: CancelWorkshopOrderPreviewIssuedItem[]
  selectedLocations: Record<string, string>
  onReturnLocationChange?: (reservationId: string, choice: string) => void
}

/** Without its booking a part cannot go back, so there is nothing to choose. */
function MissingBookingRow({ part }: { part: CancelWorkshopOrderPreviewIssuedItem }) {
  const { t } = useTranslation('workshop')
  const formatQty = useQuantityWithUnit()
  return (
    <li className="rounded-md border bg-muted/30 p-3 space-y-0.5" data-testid={`cancel-issued-part-${part.reservationId}`}>
      <p className="text-sm font-medium leading-snug">
        {formatQty(part.quantity, part.unit)} {part.itemNo || part.description}
      </p>
      <p className="text-xs text-muted-foreground">{t('statusMenu.dialog.issuedMissingBooking')}</p>
    </li>
  )
}

/** AUT-4826: issued parts go back to a bin with the cancellation. A part that does not come back has to be billed. */
export function IssuedPartsReturnSection({
  issued,
  bins,
  isCancelling,
}: {
  issued: IssuedPartsReturn
  bins: StorageLocation[]
  isCancelling: boolean
}) {
  const { t } = useTranslation('workshop')
  if (issued.parts.length === 0) return null

  return (
    <div className="space-y-2.5" data-testid="cancel-order-issued-parts">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('statusMenu.dialog.issuedHeading')}</p>
      <p className="text-sm">{t('statusMenu.dialog.issuedNotBack')}</p>
      <ul className="space-y-2.5">
        {issued.parts.map((part) =>
          part.issueSource === 'MISSING' ? (
            <MissingBookingRow key={part.reservationId} part={part} />
          ) : (
            <PartReturnRow
              key={part.reservationId}
              part={part}
              bins={bins}
              selectedId={issued.selectedLocations[part.reservationId] ?? ''}
              isCancelling={isCancelling}
              onReturnLocationChange={issued.onReturnLocationChange}
              rowTestId="cancel-issued-part"
              selectTestId="cancel-issued-return-bin"
              selectLabel={t('statusMenu.dialog.issuedReturnLocationLabel')}
              mayStayIssued={part.issueSource === 'BEFORE_CUTOVER'}
            />
          ),
        )}
      </ul>
    </div>
  )
}
