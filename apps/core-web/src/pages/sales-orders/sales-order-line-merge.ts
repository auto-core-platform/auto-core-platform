import { lineDiscountPayload, type SalesOrderItemForm } from './sales-order-form'

export type SalesOrderLineField = 'description' | 'article' | 'quantity' | 'price' | 'tax' | 'discount' | 'core'

/** What the user has to look at before saving a merged order. `theirs` holds the other person's value. */
export type SalesOrderLineNote =
  | { kind: 'changed'; line: string; theirs: SalesOrderItemForm; fields: SalesOrderLineField[] }
  | { kind: 'removed' | 'kept'; line: string }

const READERS: Record<SalesOrderLineField, (item: SalesOrderItemForm) => unknown> = {
  description: (item) => item.description,
  article: (item) => item.catalog_item_id ?? (item.is_labor ? 'labor' : ''),
  quantity: (item) => Number(item.quantity),
  price: (item) => Number(item.unit_price),
  tax: (item) => (item.tax_rate === undefined ? '' : Number(item.tax_rate)),
  discount: (item) => JSON.stringify(lineDiscountPayload(item)),
  core: (item) => JSON.stringify([item.returned_core_quantity ?? null, item.core_charge_removed === true, item.deposit_unit_net ?? '']),
}

/** Form keys that belong to one compared field (a discount is type and value together). */
const KEYS: Record<SalesOrderLineField, Array<keyof SalesOrderItemForm>> = {
  description: ['description'],
  article: ['catalog_item_id', 'is_labor'],
  quantity: ['quantity'],
  price: ['unit_price'],
  tax: ['tax_rate'],
  discount: ['line_discount_type', 'line_discount_value'],
  core: ['returned_core_quantity', 'core_charge_removed', 'deposit_unit_net'],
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

/** A sent line as the server stores it: the description is trimmed and a missing tax rate gets the default. */
function isStoredAs(sent: SalesOrderItemForm, stored: SalesOrderItemForm) {
  const trimmed = (item: SalesOrderItemForm) => ({ ...item, description: item.description.trim() })
  const expected = { ...trimmed(sent), tax_rate: sent.tax_rate ?? stored.tax_rate }
  return sameLine(expected, trimmed(stored))
}

type StoredPair = { sent: SalesOrderItemForm; stored: SalesOrderItemForm }

/** The lines of one sent save that the server holds now. */
function storedPairs(baseIds: Map<string, SalesOrderItemForm>, sent: SalesOrderItemForm[], theirs: SalesOrderItemForm[]) {
  const claimed = new Set<string>()
  return sent.flatMap((row): StoredPair[] => {
    const stored = theirs.find((other) => {
      const id = other.order_item_id as string
      const mayBeRow = row.order_item_id ? id === row.order_item_id : !baseIds.has(id)
      return mayBeRow && !claimed.has(id) && isStoredAs(row, other)
    })
    if (!stored) return []
    claimed.add(stored.order_item_id as string)
    return [{ sent: row, stored }]
  })
}

/** Gives the user's still id-less rows the ids of the lines the lost save created. */
function adoptIds(mine: SalesOrderItemForm[], created: StoredPair[]) {
  const rows = [...mine]
  const open = (row: SalesOrderItemForm) => !row.order_item_id
  for (const { sent, stored } of created) {
    let index = rows.findIndex((row) => open(row) && sameLine(row, sent))
    if (index < 0) {
      index = rows.findIndex(
        (row) => open(row) && row.description === sent.description && row.catalog_item_id === sent.catalog_item_id,
      )
    }
    if (index < 0) continue
    rows[index] = { ...rows[index], order_item_id: stored.order_item_id, tax_rate: rows[index].tax_rate ?? stored.tax_rate }
  }
  return rows
}

/**
 * For saves whose response was lost: when the server holds what one of them sent, that save went through. Its lines
 * then count as loaded (`base`) and the user's new rows take their ids, so they are not added a second time.
 */
export function adoptLostSave(
  base: SalesOrderItemForm[],
  attempts: SalesOrderItemForm[][],
  mine: SalesOrderItemForm[],
  theirs: SalesOrderItemForm[],
): { base: SalesOrderItemForm[]; mine: SalesOrderItemForm[] } {
  const baseById = byId(base)
  let sent: SalesOrderItemForm[] = []
  let pairs: StoredPair[] = []
  for (const attempt of attempts) {
    const found = storedPairs(baseById, attempt, theirs)
    if (found.length > 0 && found.length >= pairs.length) [sent, pairs] = [attempt, found]
  }
  if (pairs.length === 0) return { base, mine }

  const storedById = byId(pairs.map((pair) => pair.stored))
  const sentById = byId(sent)
  const theirsById = byId(theirs)
  const loaded = theirs.flatMap((other) => {
    const id = other.order_item_id as string
    const line = storedById.get(id) ?? baseById.get(id)
    return line ? [line] : []
  })
  // Lines gone on the server stay part of the base, unless the lost save itself removed them.
  const gone = base.filter((line) => !theirsById.has(line.order_item_id as string) && sentById.has(line.order_item_id as string))
  const created = pairs.filter((pair) => !pair.sent.order_item_id)
  return { base: [...loaded, ...gone], mine: adoptIds(mine, created) }
}
