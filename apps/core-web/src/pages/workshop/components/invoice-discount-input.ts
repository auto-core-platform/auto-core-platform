import type { Invoice } from '@/api/types'
import type { UpdateInvoiceDiscountPayload } from '@/api/invoices'
import { parseDiscount, type DiscountMode } from '@/components/workshop/line-discount'
import { parseLocalizedAmount } from '@/lib/euro-input'

/** The stored invoice discount as the field shows it, with the decimal sign of the UI language. */
export function storedInvoiceDiscount(invoice: Invoice, language: string): { mode: DiscountMode; text: string } {
  const { global_discount_type: type, global_discount_value: value } = invoice
  return {
    mode: type ?? 'PERCENTAGE',
    text: type && value != null ? String(Number(value)).replace('.', language.startsWith('en') ? '.' : ',') : '',
  }
}

/** A EUR amount in the format of the UI language ("1.200" is 1200 in German); 0 when empty, null when unreadable. */
function parseAmount(text: string, language: string): number | null {
  const amount = text.replace('€', '').trim()
  return amount ? parseLocalizedAmount(amount, language) : 0
}

/** Empty or 0 removes the discount; null for what the server would not take. */
export function invoiceDiscountPayload(
  mode: DiscountMode,
  text: string,
  language: string,
): UpdateInvoiceDiscountPayload | null {
  const value = mode === 'PERCENTAGE' ? parseDiscount(text) : parseAmount(text, language)
  if (value === null || (mode === 'PERCENTAGE' && value > 100)) return null
  return value === 0
    ? { globalDiscountType: null, globalDiscountValue: null }
    : { globalDiscountType: mode, globalDiscountValue: value }
}

/** The agreed gross price: a positive amount with at most two decimals. */
export function finalPricePayload(text: string, language: string): UpdateInvoiceDiscountPayload | null {
  const value = parseAmount(text, language)
  return value ? { targetGross: value } : null
}
