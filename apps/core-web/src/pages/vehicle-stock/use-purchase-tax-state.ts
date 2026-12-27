import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import type { VehiclePurchase } from '@/api/vehicle-stock'
import { useTaxGapReason } from './PurchaseTaxSection'
import { awaitsTradeInIntake, isBusinessSeller, purchaseTaxGap, tradeInTaxGap, type PurchaseTaxForm } from './purchase-tax'

type SellerForm = PurchaseTaxForm & { seller_type: 'VENDOR' | 'CUSTOMER'; customer_id: string }

/** AUT-3579: whether the seller is a business, and which tax answer still blocks receiving. */
export function usePurchaseTaxState(
  form: SellerForm,
  customer: Customer | null,
  isDraft: boolean,
  purchaseId: string,
  stored: VehiclePurchase | undefined,
) {
  const { t } = useTranslation('vehicleStock')
  const business = isBusinessSeller(
    form.seller_type,
    customer?.id === form.customer_id ? customer?.type : undefined,
  )
  const draftGap = isDraft ? purchaseTaxGap(form, business) : null
  const taxGap = awaitsTradeInIntake(stored) ? tradeInTaxGap(form, business, stored) : draftGap
  const missing = useTaxGapReason(taxGap === 'unsaved' ? null : taxGap)
  const reason = taxGap === 'unsaved' ? t('purchase.tax.reasonUnsaved') : missing
  return { business, taxGap, receiveBlockedReason: purchaseId ? reason : null }
}
