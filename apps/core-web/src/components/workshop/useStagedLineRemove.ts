import { useState } from 'react'
import type { TaskLineItem } from './TaskLineItemEditor'

export function useStagedLineRemove(
  lineItems: TaskLineItem[],
  removeLineItem: (id: string) => void,
  onLineItemsChange: (items: TaskLineItem[], options?: { returnLocationId?: string }) => void,
) {
  const [linePendingReturnRemove, setLinePendingReturnRemove] = useState<TaskLineItem | null>(null)

  function handleRemoveLineItem(id: string) {
    const target = lineItems.find((candidate) => candidate.id === id)
    if (target && target.type === 'PART' && (target.stagedQty ?? 0) > 0) {
      setLinePendingReturnRemove(target)
      return
    }
    removeLineItem(id)
  }

  function confirmReturnRemove({ returnLocationId }: { returnLocationId: string }) {
    if (!linePendingReturnRemove) return
    const targetId = linePendingReturnRemove.id
    setLinePendingReturnRemove(null)
    onLineItemsChange(
      lineItems.filter((candidate) => candidate.id !== targetId && candidate.linkedLineId !== targetId),
      { returnLocationId },
    )
  }

  return {
    linePendingReturnRemove,
    closeReturnRemove: () => setLinePendingReturnRemove(null),
    handleRemoveLineItem,
    confirmReturnRemove,
  }
}
