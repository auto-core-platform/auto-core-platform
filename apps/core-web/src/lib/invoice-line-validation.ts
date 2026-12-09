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
}

export function invoiceLineErrors(line: Pick<ValidatableLine, 'description' | 'quantity'>): InvoiceLineErrors {
  return {
    description: line.description.trim() === '',
    quantity: !(line.quantity > 0),
  }
}

export function invoiceLineHasError(
  line: Pick<ValidatableLine, 'description' | 'quantity'> & { tax_rate?: number },
  allowedRates: readonly number[] = DEFAULT_INVOICE_TAX_RATES,
): boolean {
  const errors = invoiceLineErrors(line)
  return (
    errors.description ||
    errors.quantity ||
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
