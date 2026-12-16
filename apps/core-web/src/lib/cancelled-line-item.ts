/** A cancelled part line is history: hidden in the editor and never sent in a replace. */
function isCancelledLineItem(item: {
  partExecutionStatus?: string | null
}): boolean {
  return item.partExecutionStatus === 'CANCELLED'
}

export function withoutCancelledLineItems<T extends { partExecutionStatus?: string | null }>(
  items: T[],
): T[] {
  return items.filter((item) => !isCancelledLineItem(item))
}
