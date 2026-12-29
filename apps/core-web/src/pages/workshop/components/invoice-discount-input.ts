import type { Invoice } from '@/api/types'
import type { UpdateInvoiceDiscountPayload } from '@/api/invoices'
import { parseDiscount, type DiscountMode } from '@/components/workshop/line-discount'

/** The stored invoice discount as the field shows it, with a decimal comma. */
export function storedInvoiceDiscount(invoice: Invoice): { mode: DiscountMode; text: string } {
  const { global_discount_type: type, global_discount_value: value } = invoice
  return {
    mode: type ?? 'PERCENTAGE',
    text: type && value != null ? String(Number(value)).replace('.', ',') : '',
  }
}

/** Empty or 0 removes the discount; null for what the server would not take. */
export function invoiceDiscountPayload(mode: DiscountMode, text: string): UpdateInvoiceDiscountPayload | null {
  const value = parseDiscount(text)
  if (value === null || (mode === 'PERCENTAGE' && value > 100)) return null
  return value === 0
    ? { globalDiscountType: null, globalDiscountValue: null }
    : { globalDiscountType: mode, globalDiscountValue: value }
}

/** The agreed gross price: a positive amount with at most two decimals. */
export function finalPricePayload(text: string): UpdateInvoiceDiscountPayload | null {
  const value = parseDiscount(text.replace('€', ''))
  return value ? { targetGross: value } : null
}
