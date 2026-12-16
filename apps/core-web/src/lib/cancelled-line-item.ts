/** A cancelled part line is history: hidden in the editor and never sent in a replace. */
export function isCancelledLineItem(item: {
  partExecutionStatus?: string | null
}): boolean {
  return item.partExecutionStatus === 'CANCELLED'
}
