import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventoryItem, useUpdateInventoryItem } from '@/api/inventory'
import { usePriceJumpThreshold, useRetailSuggestion } from '@/api/margin-rules'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { useDebouncedCost } from './RetailSuggestion'

type ReceiveRetailHintProps = {
  itemId: string
  open: boolean
  /** Unit cost typed into the receipt; null while empty or invalid. */
  enteredCost: number | null
}

/** True when the rule price moves the current retail price by more than the price jump threshold. */
export function exceedsPriceJump(current: number, suggested: number, thresholdPercent: number): boolean {
  if (current <= 0) return suggested > 0
  return (Math.abs(suggested - current) / current) * 100 > thresholdPercent
}

/** Goods receipt with a new unit cost: offers the retail price per margin rule when it jumps past the threshold. */
export function ReceiveRetailHint({ itemId, open, enteredCost }: ReceiveRetailHintProps) {
  const { t } = useTranslation('inventory')
  const { data: item } = useInventoryItem(open ? itemId : '')
  const { data: threshold } = usePriceJumpThreshold()
  const cost = useDebouncedCost(enteredCost === null ? '' : String(enteredCost))
  const { data } = useRetailSuggestion({ cost, brandId: item?.brand_id }, open)
  const update = useUpdateInventoryItem(itemId)
  const suggested = data?.retail_price
  if (!item || suggested == null || cost === null || cost === item.cost_price) return null
  const limit = threshold?.price_jump_threshold_percent ?? 0
  if (!exceedsPriceJump(item.price, suggested, limit)) return null

  const apply = async () => {
    try {
      await update.mutateAsync({
        sku: item.sku,
        name: item.name,
        cost_price: item.cost_price,
        retail_price: suggested,
        brandId: item.brand_id ?? undefined,
      })
      toast.success(t('retailSuggestion.receiveApplied'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('retailSuggestion.receiveFailed')))
    }
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 p-2 text-sm"
      data-testid="receive-retail-hint"
    >
      <span>
        {t('retailSuggestion.receiveText', {
          price: formatCurrency(suggested),
          current: formatCurrency(item.price),
        })}
      </span>
      <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={update.isPending} onClick={() => void apply()}>
        {t('retailSuggestion.receiveApply')}
      </Button>
    </div>
  )
}
