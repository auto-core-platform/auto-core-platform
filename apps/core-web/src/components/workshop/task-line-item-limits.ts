/** Largest values the Decimal(10,3) / Decimal(10,2) line columns hold (AUT-2495); mirrors the API caps. */
export const LINE_ITEM_LIMITS = {
  qty: 9_999_999.999,
  price: 99_999_999.99,
  hours: 99_999_999.99,
} as const

export type LineItemLimitField = keyof typeof LINE_ITEM_LIMITS

export function exceedsLineItemLimit(field: LineItemLimitField, value: number): boolean {
  return value > LINE_ITEM_LIMITS[field]
}


/** A save the server refused because the order total would pass the document cap (422); the typed value stays. */
export const LINE_SUM_TOO_LARGE = 'ESTIMATE_TOTAL_TOO_LARGE'
export type LineItemSaveFailure = typeof LINE_SUM_TOO_LARGE

export function isSumTooLargeError(status: number | null, code: string | undefined): boolean {
  return status === 422 && code === LINE_SUM_TOO_LARGE
}
