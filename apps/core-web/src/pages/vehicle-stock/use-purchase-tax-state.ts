import type { Customer } from '@/api/types'
import { useTaxGapReason } from './PurchaseTaxSection'
import { isBusinessSeller, purchaseTaxGap, type PurchaseTaxForm } from './purchase-tax'

type SellerForm = PurchaseTaxForm & { seller_type: 'VENDOR' | 'CUSTOMER'; customer_id: string }

/** AUT-3579: whether the seller is a business, and which tax answer still blocks receiving. */
export function usePurchaseTaxState(form: SellerForm, customer: Customer | null, isDraft: boolean, purchaseId: string) {
  const business = isBusinessSeller(
    form.seller_type,
    customer?.id === form.customer_id ? customer?.type : undefined,
  )
  const taxGap = isDraft ? purchaseTaxGap(form, business) : null
  const reason = useTaxGapReason(taxGap)
  return { business, taxGap, receiveBlockedReason: purchaseId ? reason : null }
}
