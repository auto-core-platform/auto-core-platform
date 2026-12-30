import { draftMoneyTotals, type DraftMoneyLine } from '@/lib/invoice-draft-money'
import type { DraftDiscount } from '@/lib/invoice-discount'

interface ValidatableLine {
  description: string
  quantity: number
}

/** Rates used until the invoice reports its legal entity's rates (AT); the API is authoritative. */
export const DEFAULT_INVOICE_TAX_RATES: readonly number[] = [20, 13, 10, 0]

export function invoiceTaxRateInvalid(rate: number, allowedRates: readonly number[]): boolean {
  return !allowedRates.includes(rate)
}

/** Allowed rates, plus a legacy stored rate so the select can still show (and flag) it. */
export function invoiceTaxRateOptions(current: number, allowedRates: readonly number[]): number[] {
  return invoiceTaxRateInvalid(current, allowedRates) ? [...allowedRates, current] : [...allowedRates]
}

export interface InvoiceLineErrors {
  description: boolean
  quantity: boolean
  /** Unreadable price text (NaN); a negative price is allowed while the total is not. */
  price: boolean
}

type CheckedLine = ValidatableLine & { unit_price?: number }

export function invoiceLineErrors(line: CheckedLine): InvoiceLineErrors {
  return {
    description: line.description.trim() === '',
    quantity: !(line.quantity > 0),
    price: line.unit_price !== undefined && !Number.isFinite(line.unit_price),
  }
}

export function invoiceLineHasError(
  line: CheckedLine & { tax_rate?: number },
  allowedRates: readonly number[] = DEFAULT_INVOICE_TAX_RATES,
): boolean {
  const errors = invoiceLineErrors(line)
  return (
    errors.description ||
    errors.quantity ||
    errors.price ||
    (line.tax_rate !== undefined && invoiceTaxRateInvalid(line.tax_rate, allowedRates))
  )
}

/** Counted in whole cents with all discounts, as the server does: lines that cancel each other out are 0, not below it. */
export function invoiceTotalIsNegative(lines: readonly DraftMoneyLine[], discount?: DraftDiscount | null): boolean {
  return draftMoneyTotals(lines, discount).grossCents < 0
}
