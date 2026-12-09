interface ValidatableLine {
  description: string
  quantity: number
  unit_price: number
  tax_rate: number
}

/** VAT rates allowed on outgoing invoices (AT), mirrors the API (AUT-1607). */
export const INVOICE_TAX_RATES = [20, 13, 10, 0] as const

export function invoiceTaxRateInvalid(rate: number): boolean {
  return !(INVOICE_TAX_RATES as readonly number[]).includes(rate)
}

/** Allowed rates, plus a legacy stored rate so the select can still show (and flag) it. */
export function invoiceTaxRateOptions(current: number): number[] {
  return invoiceTaxRateInvalid(current) ? [...INVOICE_TAX_RATES, current] : [...INVOICE_TAX_RATES]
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
): boolean {
  const errors = invoiceLineErrors(line)
  return (
    errors.description ||
    errors.quantity ||
    (line.tax_rate !== undefined && invoiceTaxRateInvalid(line.tax_rate))
  )
}

export function invoiceTotalIsNegative(lines: ValidatableLine[]): boolean {
  const total = lines.reduce(
    (sum, line) => sum + line.quantity * line.unit_price * (1 + line.tax_rate / 100),
    0,
  )
  return total < 0
}
