import { parseLineDecimal, type LineDecimalKind } from '@/lib/line-decimal'
import { getLineErrors, type SalesOrderItemForm, type SalesOrderLineErrors } from './sales-order-form'

export type LineProblem = {
  /** 1-based line number as shown in the lines card. */
  line: number
  /** Id of the input of the line editor. */
  fieldId: string
  reasonKey:
    | `orders.create.errors.${NonNullable<SalesOrderLineErrors[keyof SalesOrderLineErrors]>}`
    | 'orders.detail.leave.quantityMissing'
    | 'orders.detail.leave.priceMissing'
    | 'lineNumber.format'
    | 'lineNumber.tooLarge'
  /** Column name to put before a reason that does not name its field. */
  columnKey?: 'orders.create.columns.qty' | 'orders.create.columns.price'
}

const FIELDS = [
  ['description', 'description'],
  ['quantity', 'quantity'],
  ['unit_price', 'price'],
  ['discount', 'discount'],
] as const

const NUMBERS = {
  quantity: { kind: 'qty', missing: 'orders.detail.leave.quantityMissing', column: 'orders.create.columns.qty' },
  unit_price: { kind: 'price', missing: 'orders.detail.leave.priceMissing', column: 'orders.create.columns.price' },
} as const satisfies Record<string, { kind: LineDecimalKind; missing: string; column: string }>

/** Why the typed text of a quantity or price is no number (the form only holds NaN then), else null. */
function textProblem(
  key: (typeof FIELDS)[number][0],
  item: SalesOrderItemForm,
  text: string,
): Pick<LineProblem, 'reasonKey' | 'columnKey'> | null {
  if ((key !== 'quantity' && key !== 'unit_price') || !Number.isNaN(Number(item[key]))) return null
  const { kind, missing, column } = NUMBERS[key]
  const error = parseLineDecimal(kind, text).error
  if (error === 'required') return { reasonKey: missing }
  return error ? { reasonKey: `lineNumber.${error}`, columnKey: column } : null
}

/** The first invalid field of the lines, in the order the editor shows them. `textOf` reads what an input shows. */
export function findLineProblem(items: SalesOrderItemForm[], textOf: (fieldId: string) => string): LineProblem | null {
  for (const [index, item] of items.entries()) {
    const errors = getLineErrors(item)
    for (const [key, suffix] of FIELDS) {
      const error = errors[key]
      if (!error) continue
      const fieldId = `line-${index}-${suffix}`
      return {
        line: index + 1,
        fieldId,
        ...(textProblem(key, item, textOf(fieldId)) ?? { reasonKey: `orders.create.errors.${error}` }),
      }
    }
  }
  return null
}
