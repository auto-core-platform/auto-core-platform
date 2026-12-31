import type { SupplierEInvoiceComparisonLine } from '@/api/supplier-e-invoices'

type FileLine = Pick<SupplierEInvoiceComparisonLine, 'fileQuantity' | 'fileUnitCode'>
type FileUnit = { names: readonly string[]; factor: number }

const MAX_QUANTITY = 99_999

/** Names of our units, also as an earlier import stored them (UNIT_ALIASES of the API). */
const PIECES = ['pcs', 'pc', 'piece', 'pieces', 'stk', 'stk.', 'stück', 'stueck', 'stck', 'st', 'st.']
const LITRES = ['l', 'ltr', 'liter']
const METRES = ['m', 'meter']
const KILOGRAMS = ['kg', 'kilo', 'kilogramm']
const SETS = ['set', 'satz', 'garnitur']

/** Unit codes of UN/ECE Recommendation 20 that fit our units; the same table as in the API. */
const FILE_UNITS: ReadonlyMap<string, FileUnit> = new Map([
  ['H87', { names: PIECES, factor: 1 }],
  ['C62', { names: PIECES, factor: 1 }],
  ['EA', { names: PIECES, factor: 1 }],
  ['LTR', { names: LITRES, factor: 1 }],
  ['MLT', { names: LITRES, factor: 0.001 }],
  ['MTR', { names: METRES, factor: 1 }],
  ['CMT', { names: METRES, factor: 0.01 }],
  ['MMT', { names: METRES, factor: 0.001 }],
  ['KGM', { names: KILOGRAMS, factor: 1 }],
  ['GRM', { names: KILOGRAMS, factor: 0.001 }],
  ['SET', { names: SETS, factor: 1 }],
])

function convertedQuantity(line: FileLine | undefined): { names: readonly string[]; quantity: number } | null {
  const unit = FILE_UNITS.get(line?.fileUnitCode ?? '')
  if (!unit || line?.fileQuantity == null) return null
  const thousandths = Math.abs(Number(line.fileQuantity)) * unit.factor * 1000
  const quantity = Math.round(thousandths) / 1000
  // A bill line has three decimals; the tolerance is only for binary fractions.
  if (Math.abs(thousandths - Math.round(thousandths)) > 1e-6) return null
  return quantity > 0 && quantity <= MAX_QUANTITY ? { names: unit.names, quantity } : null
}

/** The quantity of the file in our unit; null when no order line can take it as it is. */
export function usableFileQuantity(line: FileLine | undefined): number | null {
  return convertedQuantity(line)?.quantity ?? null
}

/** The quantity of the file in the unit of the order line; null when only a person can say it. */
export function fileQuantityIn(line: FileLine | undefined, unit: string): number | null {
  const converted = convertedQuantity(line)
  return converted?.names.includes(unit.trim().toLowerCase()) ? converted.quantity : null
}
