import { useId } from 'react'
import type { OnOrderPart, PartCancellationWish } from '@/api/part-cancellations'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatDate } from '@/lib/format'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { useCancellationTexts } from './use-cancellation-texts'

/** Parts still on order with supplier, state and expected date, and what the advisor wants for them. */
export function OnOrderParts({ parts, wish, onWishChange }: {
  parts: OnOrderPart[]
  wish: PartCancellationWish
  onWishChange: (wish: PartCancellationWish) => void
}) {
  const { t } = useCancellationTexts()
  const quantityWithUnit = useQuantityWithUnit()
  const headingId = useId()
  if (parts.length === 0) return null

  return (
    <div className="space-y-2" data-testid="on-order-parts">
      <p id={headingId} className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t('partCancellation.onOrder')}
      </p>
      <ul className="space-y-2">
        {parts.map((part) => (
          <li key={part.purchaseOrderItemId} className="rounded-md border bg-muted/30 p-3 text-sm">
            <p className="break-words font-medium">
              {quantityWithUnit(Number(part.quantity), part.unit)} · {part.partName}
            </p>
            <p className="break-words text-muted-foreground">
              {part.vendorName} · {t(`partCancellation.orderState.${part.state}`)}
              {part.expectedDate ? ` · ${t('partCancellation.expected', { date: formatDate(part.expectedDate) })}` : ''}
            </p>
          </li>
        ))}
      </ul>
      <ToggleGroup
        type="single"
        variant="outline"
        value={wish}
        // Radix reports '' when the active item is pressed again: keep the answer.
        onValueChange={(next) => next && onWishChange(next as PartCancellationWish)}
        aria-labelledby={headingId}
        className="flex-wrap justify-start"
      >
        <ToggleGroupItem value="CANCEL" className="min-h-11">{t('partCancellation.wish.CANCEL')}</ToggleGroupItem>
        <ToggleGroupItem value="ANY" className="min-h-11">{t('partCancellation.wish.ANY')}</ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
