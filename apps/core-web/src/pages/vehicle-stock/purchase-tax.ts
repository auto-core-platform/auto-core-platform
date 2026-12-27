/** AUT-3579: the purchase side of "which tax type is this car sold under". Mirrors the API's `vehicle-tax.ts`. */

export const BUSINESS_TAX_BASES = ['VAT_SHOWN', 'DEALER_MARGIN', 'EXEMPT_NO_VAT', 'EU_TAX_FREE'] as const
export const VEHICLE_TYPES = ['USED', 'NEW', 'DEMO'] as const

export type BusinessTaxBasis = (typeof BUSINESS_TAX_BASES)[number]
export type PurchaseVehicleType = (typeof VEHICLE_TYPES)[number]

export type PurchaseTaxForm = {
  inventory_role: PurchaseVehicleType
  /** Empty: not answered. Private sellers are never asked. */
  tax_basis: '' | BusinessTaxBasis | 'PRIVATE_SELLER'
  seller_invoice_number: string
}

export const emptyPurchaseTax: PurchaseTaxForm = {
  inventory_role: 'USED',
  tax_basis: '',
  seller_invoice_number: '',
}

/** Applied when another seller is chosen: the answer belongs to the seller. */
export const clearedSellerTaxAnswer: Pick<PurchaseTaxForm, 'tax_basis' | 'seller_invoice_number'> = {
  tax_basis: '',
  seller_invoice_number: '',
}

export function isBusinessSeller(sellerType: 'VENDOR' | 'CUSTOMER', customerType: string | undefined): boolean {
  return sellerType === 'VENDOR' || customerType === 'COMPANY'
}

export function needsSellerInvoiceNumber(basis: PurchaseTaxForm['tax_basis']): boolean {
  return basis === 'EXEMPT_NO_VAT' || basis === 'EU_TAX_FREE'
}

/** What still blocks completing the purchase of a business seller; saving the draft stays possible. */
export function purchaseTaxGap(form: PurchaseTaxForm, business: boolean): 'basis' | 'invoice' | null {
  if (!business) return null
  if (!form.tax_basis || form.tax_basis === 'PRIVATE_SELLER') return 'basis'
  if (needsSellerInvoiceNumber(form.tax_basis) && !form.seller_invoice_number.trim()) return 'invoice'
  return null
}

type StoredPurchase = {
  acquisition_kind?: string
  status: string
  tax_basis?: string | null
  seller_invoice_number?: string | null
}

/** A trade-in draft: its sale edits it, the purchase page only books it in (AUT-3586). */
export function awaitsTradeInIntake(purchase: StoredPurchase | undefined): purchase is StoredPurchase {
  return purchase?.acquisition_kind === 'TRADE_IN' && purchase.status === 'DRAFT'
}

/**
 * Receiving a trade-in books the stored tax answer, as the page saves none of its fields. So the answer must be
 * complete and be the shown one. A cleared optional invoice number cannot be saved, so it does not block.
 */
export function tradeInTaxGap(
  form: PurchaseTaxForm,
  business: boolean,
  stored: StoredPurchase,
): ReturnType<typeof purchaseTaxGap> | 'unsaved' {
  if (!business) return null
  const gap = purchaseTaxGap(form, business)
  if (gap) return gap
  const number = form.seller_invoice_number.trim()
  const unsaved =
    form.tax_basis !== (stored.tax_basis ?? '') || (number !== '' && number !== (stored.seller_invoice_number ?? '').trim())
  return unsaved ? 'unsaved' : null
}

/** The tax type the car will be sold under, or null while a business seller has not answered. */
export function purchaseSaleScheme(form: PurchaseTaxForm, business: boolean): 'standard' | 'margin' | null {
  if (form.inventory_role !== 'USED') return 'standard'
  if (business && !form.tax_basis) return null
  return form.tax_basis === 'VAT_SHOWN' || form.tax_basis === 'EU_TAX_FREE' ? 'standard' : 'margin'
}

export function purchaseTaxToPayload(form: PurchaseTaxForm) {
  return {
    inventory_role: form.inventory_role,
    tax_basis: form.tax_basis || undefined,
    seller_invoice_number: form.seller_invoice_number.trim() || undefined,
  }
}
