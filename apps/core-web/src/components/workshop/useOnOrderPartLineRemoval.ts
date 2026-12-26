import { useOnOrderLineRemoval } from '@/features/part-cancellations/use-on-order-line-removal'
import type { TaskLineItem } from './TaskLineItemEditor'

/** Ids of lines the server knows; a line added but not yet saved (`li-…`) cannot be on order. */
function storedPartLineIds(lineItems: TaskLineItem[]): string {
  return lineItems
    .filter((line) => line.type === 'PART' && !line.id.startsWith('li-'))
    .map((line) => line.id)
    .join(',')
}

export function useOnOrderPartLineRemoval(lineItems: TaskLineItem[], enabled: boolean) {
  const ids = storedPartLineIds(lineItems)
  return useOnOrderLineRemoval({ workshopLineItemIds: ids }, enabled && ids !== '')
}
