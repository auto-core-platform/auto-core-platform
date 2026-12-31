import { useTranslation } from 'react-i18next'
import { formatQuantityLocalized } from '@/lib/format/display'
import { useUnitLabel } from '@/lib/inventory-unit'
import type { DeliveryLine } from './sales-order-delivery-return'

type LineUnit = Pick<DeliveryLine, 'unit' | 'books_stock'>

/** "1,5 l" of a delivery line; a line without stock and without a unit shows the number alone. */
export function useDeliveryQuantity() {
  const { i18n } = useTranslation('sales')
  const unitLabel = useUnitLabel()
  return (quantity: string, line: LineUnit | undefined): string => {
    const unit = line && (line.books_stock || line.unit) ? unitLabel(line.unit) : ''
    return `${formatQuantityLocalized(quantity, i18n.language)} ${unit}`.trim()
  }
}

/** "OF-1025 · Ölfilter" */
export function deliveryPartText(line: Pick<DeliveryLine, 'part_number' | 'description'> | undefined): string {
  return [line?.part_number, line?.description].filter(Boolean).join(' · ')
}
