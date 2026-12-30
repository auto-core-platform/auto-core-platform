import type { UnbilledReceiptItem } from '@/api/types'

type Delivery = UnbilledReceiptItem['deliveries'][number]

/** What the offer needs of an order line. */
export type DeliveredGoods = Pick<UnbilledReceiptItem, 'quantityPending'> &
  Partial<Pick<UnbilledReceiptItem, 'quantityReceived' | 'quantityBilledElsewhere' | 'deliveries'>>

export interface DeliveryOffer {
  /** Quantity the picker offers: everything pending, or with a day only what arrived up to it. */
  quantity: number
  /** Part of it that arrived with a known day; "take all" takes only this. */
  dated: number
  /** Goods received without a receipt document are part of the offer. */
  hasUndated: boolean
  /** The dated deliveries the offer comes from, oldest first. */
  deliveries: Delivery[]
}

const toThousandths = (value: number) => Math.round(value * 1000)

/** Drops the oldest deliveries that other bills have used up completely. */
function withoutBilled(deliveries: Delivery[], billed: number): Delivery[] {
  let rest = billed
  return deliveries.filter((delivery) => {
    const quantity = toThousandths(delivery.quantity)
    const isBilled = rest >= quantity
    rest = isBilled ? rest - quantity : 0
    return !isBilled
  })
}

/**
 * AUT-4880: what of an order line is still to be billed for deliveries up to `until` (ISO day, empty = no limit).
 * Other bills use up the goods without a delivery day first, then the oldest deliveries.
 */
export function deliveryOffer(item: DeliveredGoods, until: string): DeliveryOffer {
  const all = item.deliveries ?? []
  const sum = (deliveries: Delivery[]) => deliveries.reduce((total, { quantity }) => total + toThousandths(quantity), 0)
  const pending = toThousandths(item.quantityPending)
  const billedElsewhere = toThousandths(item.quantityBilledElsewhere ?? 0)
  const undated = Math.max(0, toThousandths(item.quantityReceived ?? 0) - sum(all))
  const undatedOpen = Math.min(pending, Math.max(0, undated - billedElsewhere))
  const billedOfDated = Math.max(0, billedElsewhere - undated)

  const arrived = until ? all.filter((delivery) => delivery.receivedOn <= until) : all
  const dated = Math.min(pending, Math.max(0, sum(arrived) - billedOfDated))
  return {
    // Without a day nothing changes: the server's pending quantity counts.
    quantity: until ? Math.min(pending, undatedOpen + dated) / 1000 : item.quantityPending,
    dated: dated / 1000,
    hasUndated: undatedOpen > 0,
    deliveries: dated > 0 ? withoutBilled(arrived, billedOfDated) : [],
  }
}
