import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import { formatPercent } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'

type DiscountTakeover = NonNullable<Invoice['discount_takeover']>

/** What the next draft takes over, and its total from the server before down payments. */
export type UpcomingDiscount = { takeover: DiscountTakeover; gross: string }

/** AUT-4829: the total discount a draft took over from the credited invoice, or could not; `gross`: no draft yet. */
export function DiscountTakeoverLine({ takeover, gross }: { takeover: DiscountTakeover; gross?: string }) {
  const { t } = useTranslation('workshop')
  const value = Number(takeover.value)
  const texts = {
    number: takeover.invoice_number,
    discount: takeover.type === 'PERCENTAGE' ? formatPercent(value, { maximumFractionDigits: 2 }) : formatCurrency(value),
  }
  const text = () => {
    if (!takeover.taken_over) return t('invoiceDiscount.notTakenOver', texts)
    if (gross === undefined) return t('invoiceDiscount.takenOver', texts)
    return t('invoiceDiscount.upcoming', { ...texts, gross: formatCurrency(Number(gross)) })
  }
  return (
    <p className='text-right text-xs text-muted-foreground' data-testid='checkout-invoice-discount-takeover'>
      {text()}
    </p>
  )
}
