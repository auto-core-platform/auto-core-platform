import { useTranslation } from 'react-i18next'
import { formatNumber } from '@/lib/format'
import { LINE_ITEM_LIMITS, lineItemLimitErrorId, type LineItemLimitField } from './task-line-item-limits'

/** Field error under a line input whose value is above the column cap; the typed value stays in the field. */
export function LineItemLimitError({ itemId, field }: { itemId: string; field: LineItemLimitField }) {
  const { t } = useTranslation('workshop')
  const max = formatNumber(LINE_ITEM_LIMITS[field], { maximumFractionDigits: 3 })
  const message = {
    qty: t('taskLineEditor.limit.qty', { max }),
    price: t('taskLineEditor.limit.price', { max }),
    hours: t('taskLineEditor.limit.hours', { max }),
  }[field]
  return (
    <p id={lineItemLimitErrorId(itemId, field)} role='alert' className='mt-1 max-w-32 text-xs text-destructive'>
      {message}
    </p>
  )
}
