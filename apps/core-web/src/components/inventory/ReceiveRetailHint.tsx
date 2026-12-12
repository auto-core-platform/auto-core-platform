import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useInventoryItem, useUpdateInventoryItem } from '@/api/inventory'
import { usePriceJumpThreshold, useRetailSuggestion } from '@/api/margin-rules'
import { Checkbox } from '@/components/ui/checkbox'
import { formatCurrency } from '@/lib/format'
import { useDebouncedCost } from './RetailSuggestion'

export type RetailOffer = { suggested: number; current: number }

/** True when the rule price moves the current retail price by more than the price jump threshold. */
export function exceedsPriceJump(current: number, suggested: number, thresholdPercent: number): boolean {
  if (current <= 0) return suggested > 0
  return (Math.abs(suggested - current) / current) * 100 > thresholdPercent
}

/** Rule retail price for the unit cost of a goods receipt; null unless it jumps past the threshold. */
export function useReceiveRetailOffer(itemId: string, open: boolean, enteredCost: number | null): RetailOffer | null {
  const { data: item } = useInventoryItem(open ? itemId : '')
  const cost = useDebouncedCost(enteredCost === null ? '' : String(enteredCost))
  const { data } = useRetailSuggestion({ cost, brandId: item?.brand_id, itemId }, open)
  const suggested = data?.retail_price
  const { data: threshold } = usePriceJumpThreshold(suggested != null)
  if (!item || !threshold || suggested == null || cost === null || cost === item.cost_price) return null
  if (!exceedsPriceJump(item.price, suggested, threshold.price_jump_threshold_percent)) return null
  return { suggested, current: item.price }
}

/** Saves the offered retail price; called only after the receipt was booked. */
export function useApplyReceiveRetail(itemId: string) {
  const { data: item } = useInventoryItem(itemId)
  const update = useUpdateInventoryItem(itemId)
  return async (offer: RetailOffer) => {
    if (!item) return
    await update.mutateAsync({
      sku: item.sku,
      name: item.name,
      cost_price: item.cost_price,
      retail_price: offer.suggested,
      brandId: item.brand_id ?? undefined,
    })
  }
}

/** Offer, tick state and the post-receipt save of the retail price adjustment of a goods receipt. */
export function useReceiveRetailAdjust(itemId: string, open: boolean, enteredCost: number | null) {
  const offer = useReceiveRetailOffer(itemId, open, enteredCost)
  const applyRetail = useApplyReceiveRetail(itemId)
  const [adjust, setAdjust] = React.useState(false)
  React.useEffect(() => {
    if (!open) setAdjust(false)
  }, [open])
  const afterReceive = offer && adjust ? () => applyRetail(offer) : undefined
  return { offer, adjust, setAdjust, afterReceive }
}

/** Choice to adjust the retail price with the receipt; nothing is saved until the receipt is booked. */
export function ReceiveRetailHint({
  offer,
  checked,
  onCheckedChange,
}: {
  offer: RetailOffer
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <label
      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/40 p-2 text-sm"
      data-testid="receive-retail-hint"
    >
      <Checkbox checked={checked} onCheckedChange={(next) => onCheckedChange(next === true)} />
      <span>
        {t('retailSuggestion.receiveText', {
          price: formatCurrency(offer.suggested),
          current: formatCurrency(offer.current),
        })}
      </span>
    </label>
  )
}
