/** Router state that opens the order picker on the invoice list. */
export const INVOICE_ORDER_PICKER_STATE = { openOrderPicker: true } as const

export function wantsInvoiceOrderPicker(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { openOrderPicker?: unknown }).openOrderPicker === true)
}
