interface ValidatableLine {
  description: string
  quantity: number
  unit_price: number
  tax_rate: number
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

type CheckedLine = Pick<ValidatableLine, 'description' | 'quantity'> & { unit_price?: number }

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

export function invoiceTotalIsNegative(lines: ValidatableLine[]): boolean {
  const total = lines.reduce(
    (sum, line) => sum + line.quantity * line.unit_price * (1 + line.tax_rate / 100),
    0,
  )
  return total < 0
}
