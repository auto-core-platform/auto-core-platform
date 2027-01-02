import { useTranslation } from 'react-i18next'
import type { PurchaseInvoiceHold } from '@/api/purchase-invoice-hold'
import { Badge } from '@/components/ui/badge'
import { formatCurrency } from '@/lib/format'

/** "Nicht zahlen: Falscher Preis", with the held amount when only a part is held (AUT-4911). */
export function PurchaseBillHoldMark({ hold }: { hold: PurchaseInvoiceHold | null | undefined }) {
  const { t } = useTranslation('finance')
  if (!hold) return null
  const reason = t(`purchaseBills.hold.reasons.${hold.reason}`)
  return (
    <Badge variant="outline" className="border-warning text-warning" data-testid="purchase-bill-hold-mark">
      {Number(hold.payable_amount) > 0
        ? t('purchaseBills.hold.markPart', { reason, amount: formatCurrency(Number(hold.held_amount)) })
        : t('purchaseBills.hold.mark', { reason })}
    </Badge>
  )
}

/** What may still be paid of a partly held bill, under the open amount. */
export function PurchaseBillPayableRest({ hold }: { hold: PurchaseInvoiceHold | null | undefined }) {
  const { t } = useTranslation('finance')
  if (!hold || !(Number(hold.payable_amount) > 0)) return null
  return (
    <span className="block text-xs font-normal text-muted-foreground" data-testid="purchase-bill-payable-rest">
      {t('purchaseBills.hold.payable', { amount: formatCurrency(Number(hold.payable_amount)) })}
    </span>
  )
}
