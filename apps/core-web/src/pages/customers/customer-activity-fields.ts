/** Names of the fields an audit entry changed; values (old or new) are never read (AUT-2665). */
export function auditChangedFieldNames(summary: Record<string, unknown>): string[] {
  const fields = summary.changed_fields
  if (!Array.isArray(fields)) return []
  return [...new Set(fields.filter((f): f is string => typeof f === 'string' && f.length > 0))]
}

/** An audit card without a recognisable change says nothing and is hidden. */
export function hasVisibleChange(item: { type: string; summary: Record<string, unknown> }): boolean {
  if (item.type !== 'audit') return true
  const action = item.summary.action
  const isUpdate = typeof action === 'string' && action.toUpperCase() === 'UPDATE'
  return !isUpdate || auditChangedFieldNames(item.summary).length > 0
}
