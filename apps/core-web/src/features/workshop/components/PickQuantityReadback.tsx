import { parsePickQuantity } from '@/features/workshop/pick-units'
import { formatQuantity } from '@/lib/format/display'
import { useUnitLabel } from '@/lib/inventory-unit'

/** How the field reads a grouped text ("1.200" → "= 1.200 Stk."), shown before anything is booked. */
export function PickQuantityReadback({ raw, unit }: { raw: string; unit?: string | null }) {
  const unitLabel = useUnitLabel()
  const quantity = parsePickQuantity(raw, unit)
  if (quantity === null || quantity < 1000 || !/\D/.test(raw.trim())) return null
  return (
    <div data-testid='pick-quantity-readback' aria-live='polite' className='mt-1 text-right text-xs text-muted-foreground'>
      {`= ${formatQuantity(quantity)} ${unitLabel(unit)}`}
    </div>
  )
}
