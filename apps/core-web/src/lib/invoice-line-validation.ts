interface ValidatableLine {
  description: string
  quantity: number
  unit_price: number
  tax_rate: number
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

export function invoiceLineHasError(line: Pick<ValidatableLine, 'description' | 'quantity'>): boolean {
  const errors = invoiceLineErrors(line)
  return errors.description || errors.quantity
}

export function invoiceTotalIsNegative(lines: ValidatableLine[]): boolean {
  const total = lines.reduce(
    (sum, line) => sum + line.quantity * line.unit_price * (1 + line.tax_rate / 100),
    0,
  )
  return total < 0
}
