import type { OrderFileColumn, OrderFileSpec } from '@/api/order-files'

export const ORDER_FIELDS: OrderFileColumn['field'][] = [
  'customerNumber',
  'orderNumber',
  'lineNumber',
  'partNumber',
  'quantity',
  'unit',
  'orderType',
  'wantedDate',
  'reference',
  'description',
  'fixed',
]

export const NEW_FORMAT: OrderFileSpec = {
  fileType: 'CSV',
  delimiter: ';',
  charset: 'windows-1252',
  lineEnd: 'CRLF',
  header: false,
  wholeQuantities: true,
  columns: [{ field: 'partNumber' }, { field: 'quantity' }],
}

export function moveColumn(columns: OrderFileColumn[], index: number, step: -1 | 1): OrderFileColumn[] {
  const target = index + step
  if (target < 0 || target >= columns.length) return columns
  const next = [...columns]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

/** Why the format cannot be saved yet, or null. The server checks the same rules. */
export function formatProblem(name: string, spec: OrderFileSpec): 'name' | 'columns' | 'text' | 'length' | null {
  if (!name.trim()) return 'name'
  if (spec.columns.length === 0) return 'columns'
  if (spec.columns.some((column) => column.field === 'fixed' && !column.text)) return 'text'
  if (spec.fileType === 'FIXED' && spec.columns.some((column) => !column.length)) return 'length'
  return null
}
