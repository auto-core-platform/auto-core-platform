import type { UseFieldArrayReturn, UseFormReturn } from 'react-hook-form'
import type { SalesOrderForm, SalesOrderItemForm } from './sales-order-form'

export type SalesOrderLineRows = Pick<UseFieldArrayReturn<SalesOrderForm, 'items'>, 'insert' | 'move' | 'remove'>

/** For every new line the index of the form row that shows it already (undefined for a line that is new here). */
function matchRows(current: SalesOrderItemForm[], next: SalesOrderItemForm[]) {
  const free = new Set(current.keys())
  const matches: Array<number | undefined> = next.map(() => undefined)
  const claim = (same: (row: SalesOrderItemForm, line: SalesOrderItemForm) => boolean) =>
    next.forEach((line, i) => {
      const found = matches[i] === undefined ? [...free].find((j) => same(current[j], line)) : undefined
      if (found === undefined) return
      matches[i] = found
      free.delete(found)
    })
  claim((row, line) => row === line)
  claim((row, line) => Boolean(line.order_item_id) && row.order_item_id === line.order_item_id)
  // A line that got or lost its id (stored without an answer, or removed by the other person and kept).
  claim((row, line) => row.description === line.description && row.catalog_item_id === line.catalog_item_id)
  return { matches, unused: [...free] }
}

function writeChangedFields(form: UseFormReturn<SalesOrderForm>, index: number, line: SalesOrderItemForm) {
  const row = form.getValues(`items.${index}`)
  const keys = new Set([...Object.keys(row), ...Object.keys(line)]) as Set<keyof SalesOrderItemForm>
  for (const key of keys) {
    if (!Object.is(row[key], line[key])) form.setValue(`items.${index}.${key}`, line[key])
  }
}

function updateRows(form: UseFormReturn<SalesOrderForm>, rows: SalesOrderLineRows, next: SalesOrderItemForm[]) {
  const current = [...form.getValues('items')]
  const { matches, unused } = matchRows(current, next)
  if (unused.length > 0) rows.remove(unused)
  /** Old index of the row at each position now; -1 for an inserted row. */
  const order = [...current.keys()].filter((index) => !unused.includes(index))
  next.forEach((line, i) => {
    const match = matches[i]
    if (match === undefined) {
      rows.insert(i, line, { shouldFocus: false })
      order.splice(i, 0, -1)
      return
    }
    const position = order.indexOf(match)
    if (position !== i) {
      rows.move(position, i)
      order.splice(i, 0, ...order.splice(position, 1))
    }
    writeChangedFields(form, i, line)
  })
}

/**
 * Puts other lines into the form without rebuilding the rows: typed text, the caret and the focus of a field stay,
 * also text that is not a readable number yet. The result counts as unchanged, so it does not start a save.
 */
export function applySalesOrderLines(
  form: UseFormReturn<SalesOrderForm>,
  rows: SalesOrderLineRows,
  next: SalesOrderItemForm[],
) {
  const focused = document.activeElement
  const input = focused instanceof HTMLInputElement ? focused : null
  const before = input && { value: input.value, start: input.selectionStart, end: input.selectionEnd }
  updateRows(form, rows, next)
  form.reset(form.getValues(), { keepValues: true })
  if (!input || !before) return
  // Typing before the next frame changes the value too; that text is the user's own and must not be selected.
  let hasTyped = false
  const noteTyping = () => {
    hasTyped = true
  }
  const typingEvents = ['input', 'change']
  typingEvents.forEach((type) => input.addEventListener(type, noteTyping))
  requestAnimationFrame(() => {
    typingEvents.forEach((type) => input.removeEventListener(type, noteTyping))
    if (!input.isConnected) return
    // The user went on to another field in the meantime: the cursor stays there.
    const active = document.activeElement
    if (active && active !== document.body && active !== input) return
    // Moving a row in the page can drop the focus; taking it back must not select the typed text.
    if (document.activeElement !== input) {
      input.focus()
      input.setSelectionRange(before.start, before.end)
    }
    // The other person's value arrived in this field: selected, so typing replaces it as after a tap.
    if (!hasTyped && input.value !== before.value) input.select()
  })
}
