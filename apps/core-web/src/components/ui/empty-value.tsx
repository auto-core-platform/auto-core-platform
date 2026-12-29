import type { ReactNode } from 'react'

/** Shared placeholder for a missing value: a muted dash, left out of CSV exports (empty cell). */
export function EmptyValue() {
  return (
    <span className="text-muted-foreground" data-csv-skip data-nothing="">
      —
    </span>
  )
}

/** The value, or the muted dash when it is empty. */
export function ValueOrDash({ value }: { value: ReactNode }) {
  return value ? <>{value}</> : <EmptyValue />
}
