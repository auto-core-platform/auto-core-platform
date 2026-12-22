import { lineDiscountPayload, type SalesOrderItemForm } from './sales-order-form'

export type SalesOrderLineField = 'description' | 'article' | 'quantity' | 'price' | 'tax' | 'discount'

/** What the user has to look at before saving a merged order. `theirs` holds the other person's value. */
export type SalesOrderLineNote =
  | { kind: 'changed'; line: string; theirs: SalesOrderItemForm; fields: SalesOrderLineField[] }
  | { kind: 'removed' | 'kept'; line: string }

const READERS: Record<SalesOrderLineField, (item: SalesOrderItemForm) => unknown> = {
  description: (item) => item.description,
  article: (item) => item.catalog_item_id ?? '',
  quantity: (item) => Number(item.quantity),
  price: (item) => Number(item.unit_price),
  tax: (item) => (item.tax_rate === undefined ? '' : Number(item.tax_rate)),
  discount: (item) => JSON.stringify(lineDiscountPayload(item)),
}

/** Form keys that belong to one compared field (a discount is type and value together). */
const KEYS: Record<SalesOrderLineField, Array<keyof SalesOrderItemForm>> = {
  description: ['description'],
  article: ['catalog_item_id'],
  quantity: ['quantity'],
  price: ['unit_price'],
  tax: ['tax_rate'],
  discount: ['line_discount_type', 'line_discount_value'],
}

const FIELDS = Object.keys(READERS) as SalesOrderLineField[]

const differs = (field: SalesOrderLineField, a: SalesOrderItemForm, b: SalesOrderItemForm) =>
  READERS[field](a) !== READERS[field](b)

const sameLine = (a: SalesOrderItemForm, b: SalesOrderItemForm) => FIELDS.every((field) => !differs(field, a, b))

/** True when both lists hold the same stored lines in the same order. */
export function sameSalesOrderLines(a: SalesOrderItemForm[], b: SalesOrderItemForm[]) {
  return a.length === b.length && a.every((row, i) => row.order_item_id === b[i].order_item_id && sameLine(row, b[i]))
}

const byId = (items: SalesOrderItemForm[]) =>
  new Map(items.flatMap((item) => (item.order_item_id ? [[item.order_item_id, item] as const] : [])))

/** A line both sides still have: the user's edited fields win, every other field takes the other person's value. */
function mergeLine(
  base: SalesOrderItemForm,
  mine: SalesOrderItemForm,
  theirs: SalesOrderItemForm,
): { item: SalesOrderItemForm; note?: SalesOrderLineNote } {
  const item: Record<string, unknown> = { ...theirs }
  const clashes: SalesOrderLineField[] = []
  for (const field of FIELDS) {
    if (!differs(field, mine, base)) continue
    if (differs(field, theirs, base) && differs(field, mine, theirs)) clashes.push(field)
    for (const key of KEYS[field]) item[key] = mine[key]
  }
  const merged = item as unknown as SalesOrderItemForm
  return clashes.length > 0
    ? { item: merged, note: { kind: 'changed', line: merged.description, theirs, fields: clashes } }
    : { item: merged }
}

/**
 * Three-way merge of the order lines: `base` is what the user loaded, `mine` the form, `theirs` the server now.
 * Nothing either person entered is dropped silently: a line removed on one side and edited on the other stays.
 */
export function mergeSalesOrderLines(
  base: SalesOrderItemForm[],
  mine: SalesOrderItemForm[],
  theirs: SalesOrderItemForm[],
): { items: SalesOrderItemForm[]; notes: SalesOrderLineNote[] } {
  const baseById = byId(base)
  const mineById = byId(mine)
  const theirsById = byId(theirs)
  const items: SalesOrderItemForm[] = []
  const notes: SalesOrderLineNote[] = []

  for (const other of theirs) {
    const id = other.order_item_id as string
    const loaded = baseById.get(id)
    const own = mineById.get(id)
    if (!loaded) {
      items.push(own ?? other)
    } else if (own) {
      const { item, note } = mergeLine(loaded, own, other)
      items.push(item)
      if (note) notes.push(note)
    } else if (!sameLine(loaded, other)) {
      // The user removed it, the other person changed it: keep it.
      items.push(other)
      notes.push({ kind: 'kept', line: other.description })
    }
  }

  for (const own of mine) {
    const id = own.order_item_id
    if (!id) {
      items.push(own)
      continue
    }
    const loaded = baseById.get(id)
    if (theirsById.has(id) || !loaded || sameLine(loaded, own)) continue
    // The other person removed a line the user edited: it goes back in as a new line.
    const line: SalesOrderItemForm = { ...own }
    delete line.order_item_id
    items.push(line)
    notes.push({ kind: 'removed', line: line.description })
  }

  return { items, notes }
}
