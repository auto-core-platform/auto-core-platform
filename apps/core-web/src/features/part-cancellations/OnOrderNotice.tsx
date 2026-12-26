import { useState } from 'react'
import { toast } from 'sonner'
import { useOnOrderParts, useRecordCancelWish, type OnOrderScope, type PartCancelWish } from '@/api/part-cancellations'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatIsoDateOnly } from '@/lib/format/display'
import { getErrorMessage } from '@/lib/error-utils'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { usePartCancelTexts } from './use-part-cancel-texts'

type NoticeProps = OnOrderScope & { lineId?: string }

/**
 * The parts still on order for a job or customer order, with the advisor's wish for the parts department.
 * Nothing when there are none. `lineId` narrows it to one line.
 */
export function OnOrderNotice(props: NoticeProps) {
  return props.workshopOrderId || props.salesOrderId ? <OnOrderList {...props} /> : null
}

function OnOrderList({ lineId, ...scope }: NoticeProps) {
  const { t } = usePartCancelTexts()
  const quantityWithUnit = useQuantityWithUnit()
  const onOrder = useOnOrderParts(scope)
  const record = useRecordCancelWish()
  const [wish, setWish] = useState<PartCancelWish | ''>('')
  const parts = (onOrder.data ?? []).filter((part) => !lineId || part.lineId === lineId)

  if (onOrder.isError) {
    return <p role="alert" className="text-sm text-destructive">{t('partCancel.loadFailed')}</p>
  }
  if (parts.length === 0) return null

  const choose = (next: string) => {
    if (!next) return
    setWish(next as PartCancelWish)
    record.mutate(
      { purchaseOrderItemIds: parts.map((part) => part.purchaseOrderItemId), wish: next as PartCancelWish },
      { onError: (error) => toast.error(getErrorMessage(error, t('partCancel.saveFailed'))) },
    )
  }

  return (
    <div className="space-y-2 rounded-md border border-warning/40 p-3" data-testid="on-order-notice">
      <p className="text-sm font-medium">{t('partCancel.onOrderTitle')}</p>
      <ul className="space-y-2">
        {parts.map((part) => (
          <li key={part.purchaseOrderItemId} className="text-sm">
            <div className="break-words">
              {quantityWithUnit(Number(part.quantity), part.unit)} · {part.partLabel}
            </div>
            <div className="text-muted-foreground">
              {part.supplierName} · {t(`partCancel.orderState.${part.state}`)}
              {part.expectedDate ? ` · ${t('partCancel.expected', { date: formatIsoDateOnly(part.expectedDate) })}` : ''}
            </div>
          </li>
        ))}
      </ul>
      <ToggleGroup
        type="single"
        variant="outline"
        value={wish}
        onValueChange={choose}
        aria-label={t('partCancel.wishLabel')}
        className="flex-wrap justify-start"
      >
        <ToggleGroupItem value="CANCEL" className="min-h-11">{t('partCancel.wish.CANCEL')}</ToggleGroupItem>
        <ToggleGroupItem value="NO_MATTER" className="min-h-11">{t('partCancel.wish.NO_MATTER')}</ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
