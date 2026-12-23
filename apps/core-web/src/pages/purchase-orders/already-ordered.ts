import { getErrorBody } from '@/lib/error-utils'

/** A shortage line someone else ordered first, as named by `SHORTAGE_ALREADY_ORDERED` (AUT-2784). */
export type AlreadyOrderedLine = {
  itemNo: string
  workshopOrderNumber: string
  purchaseOrderId: string
  orderNumber: string
}

export function alreadyOrderedLines(error: unknown): AlreadyOrderedLine[] {
  const body = getErrorBody(error)
  if (body?.code !== 'SHORTAGE_ALREADY_ORDERED' || !Array.isArray(body.alreadyOrdered)) return []
  return body.alreadyOrdered as AlreadyOrderedLine[]
}
