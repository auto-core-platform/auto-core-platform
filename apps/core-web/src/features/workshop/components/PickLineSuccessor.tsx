import { PartSuccessorNotice } from '@/components/workshop/PartSuccessorNotice'
import type { WorkshopOrder } from '@/api/types'
import { canReplaceWithSuccessor } from '@/features/workshop/replace-with-successor'

/** The successor under a pick line; ordered quantity stays with its purchase order. */
export function PickLineSuccessor({ order, lineId, ordered }: { order: WorkshopOrder | null | undefined; lineId: string; ordered: number }) {
  const line = order?.tasks?.flatMap((task) => task.lineItems ?? []).find((item) => item.id === lineId)
  if (!order || !line?.catalogItemId) return null
  return (
    <PartSuccessorNotice
      orderId={order.id}
      lineId={lineId}
      catalogItemId={line.catalogItemId}
      replaceable={ordered <= 0 && canReplaceWithSuccessor(line)}
      lineName={line.description || line.itemNo}
    />
  )
}
