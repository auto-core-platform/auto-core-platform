import { getLineErrors, type SalesOrderItemForm, type SalesOrderLineErrors } from './sales-order-form'

export type LineProblem = {
  /** 1-based line number as shown in the lines card. */
  line: number
  /** Id of the input of the line editor. */
  fieldId: string
  reasonKey: `orders.create.errors.${NonNullable<SalesOrderLineErrors[keyof SalesOrderLineErrors]>}` | 'orders.detail.leave.quantityMissing'
}

const FIELDS = [
  ['description', 'description'],
  ['quantity', 'quantity'],
  ['unit_price', 'price'],
  ['discount', 'discount'],
] as const

/** The first invalid field of the lines, in the order the editor shows them. */
export function findLineProblem(items: SalesOrderItemForm[]): LineProblem | null {
  for (const [index, item] of items.entries()) {
    const errors = getLineErrors(item)
    for (const [key, suffix] of FIELDS) {
      const error = errors[key]
      if (!error) continue
      const missing = key === 'quantity' && String(item.quantity ?? '').trim() === ''
      return {
        line: index + 1,
        fieldId: `line-${index}-${suffix}`,
        reasonKey: missing ? 'orders.detail.leave.quantityMissing' : `orders.create.errors.${error}`,
      }
    }
  }
  return null
}
