import { getApiErrorBody } from '@/api/api-error'

export type UnbilledLine = {
  itemNo: string | null
  description: string
  ordered: string
  missing: string
}

/** The lines of a `SALES_ORDER_QUANTITY_UNBILLED` answer, or null for any other error. */
export function unbilledLinesFromError(error: unknown): UnbilledLine[] | null {
  const body = getApiErrorBody(error)
  if (body?.code !== 'SALES_ORDER_QUANTITY_UNBILLED') return null
  const lines = body.unbilledLines
  return Array.isArray(lines) && lines.length > 0 ? (lines as UnbilledLine[]) : null
}
