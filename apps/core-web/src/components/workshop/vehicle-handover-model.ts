/** Invoice states that count as settled for the handover note; everything else shows "Rechnung offen". */
export function isInvoiceOpen(invoice: { status?: string | null } | null | undefined): boolean {
  return !invoice || invoice.status !== 'PAID'
}
