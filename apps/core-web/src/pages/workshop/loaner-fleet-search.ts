import type { FleetRow } from './loaner-fleet-rows'

/** Letters and digits only, lower-cased, without accents: "W-ERS1UA" and "wers1ua" become the same text. */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/** True when at most one letter is wrong, missing, extra or swapped with its neighbour. */
function isWithinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let at = 0
  while (at < a.length && a[at] === b[at]) at += 1
  const restEquals = (skipA: number, skipB: number) => a.slice(at + skipA) === b.slice(at + skipB)
  if (a.length !== b.length) return a.length > b.length ? restEquals(1, 0) : restEquals(0, 1)
  return restEquals(1, 1) || (a[at] === b[at + 1] && a[at + 1] === b[at] && restEquals(2, 2))
}

const MIN_TYPO_LENGTH = 4

function containsTerm(row: FleetRow, term: string): boolean {
  return row.searchFields.some((field) => fold(field).includes(term))
}

function nearlyContainsTerm(row: FleetRow, term: string): boolean {
  if (containsTerm(row, term)) return true
  if (term.length < MIN_TYPO_LENGTH) return false
  return row.searchFields.some((field) => [field, ...field.split(/\s+/)].some((word) => isWithinOneEdit(term, fold(word))))
}

/**
 * Name, make, model, plate and current customer. Typos are only forgiven when nothing matches as typed, so a full plate
 * never pulls in its neighbours ("W-ERS1UA" next to "W-ERS2UA").
 */
export function filterFleetRows(rows: FleetRow[], search: string | undefined): FleetRow[] {
  const whole = fold(search ?? '')
  if (!whole) return rows
  const words = (search ?? '').split(/\s+/).map(fold).filter(Boolean)
  const matching = (matches: (row: FleetRow, term: string) => boolean) =>
    rows.filter((row) => matches(row, whole) || words.every((word) => matches(row, word)))
  const exact = matching(containsTerm)
  return exact.length > 0 ? exact : matching(nearlyContainsTerm)
}

/** Column id of the table to the value it is ordered by (what the cell shows, but numbers and dates as such). */
const SORT_VALUES: Record<string, (row: FleetRow) => string | number | null> = {
  displayName: (row) => row.displayName,
  vehicleLabel: (row) => row.vehicleLabel,
  returnDue: (row) => row.returnDueAt,
  dailyRate: (row) => row.dailyRateCents,
  status: (row) => row.statusLabel,
}

/** Rows without a value stay at the bottom in both directions; without a sort the overdue-first order is kept. */
export function sortFleetRows(rows: FleetRow[], field: string | undefined, direction: 'asc' | 'desc' = 'asc'): FleetRow[] {
  const valueOf = field ? SORT_VALUES[field] : undefined
  if (!valueOf) return rows
  const sign = direction === 'desc' ? -1 : 1
  return [...rows].sort((left, right) => {
    const a = valueOf(left)
    const b = valueOf(right)
    if (a === null || b === null) return Number(a === null) - Number(b === null)
    return sign * String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  })
}
