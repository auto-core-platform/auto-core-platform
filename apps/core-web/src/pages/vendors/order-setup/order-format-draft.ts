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
  'orderDate',
  'vin',
  'storagePlace',
  'backOrder',
  'shortOrderNumber',
  'lineCount',
  'totalQuantity',
  'fileCounter',
]

/** What a header or trailer record may name: values of the order or the file, not of one line. */
export const ORDER_RECORD_FIELDS: OrderFileColumn['field'][] = [
  'fixed',
  'customerNumber',
  'orderNumber',
  'orderType',
  'wantedDate',
  'orderDate',
  'backOrder',
  'shortOrderNumber',
  'lineCount',
  'totalQuantity',
  'fileCounter',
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
export function formatProblem(name: string, spec: OrderFileSpec): 'name' | 'columns' | 'text' | 'length' | 'factor' | null {
  if (!name.trim()) return 'name'
  if (spec.columns.length === 0) return 'columns'
  const columns = [...(spec.headerRecord ?? []), ...spec.columns, ...(spec.trailerRecord ?? [])]
  if (columns.some((column) => column.field === 'fixed' && !column.text)) return 'text'
  if (spec.fileType === 'FIXED' && columns.some((column) => !column.length)) return 'length'
  if (columns.some(({ factor }) => factor !== undefined && (factor < 2 || factor > 1_000_000))) return 'factor'
  return null
}
