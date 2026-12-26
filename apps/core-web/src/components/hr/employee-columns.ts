/** Columns a viewer without `employee.details.read` gets: name, role and status (AUT-3057). */
const COLLEAGUE_COLUMNS: ReadonlySet<string> = new Set(['name', 'role', 'isActive'])

export function visibleEmployeeColumns<T>(columns: T[], canReadDetails: boolean): T[] {
  if (canReadDetails) return columns
  return columns.filter((column) => COLLEAGUE_COLUMNS.has((column as { accessorKey?: string }).accessorKey ?? ''))
}

/** A handler the viewer may not use is left out, so the table shows no affordance for it. */
export function whenAllowed<T>(allowed: boolean, value: T): T | undefined {
  return allowed ? value : undefined
}
