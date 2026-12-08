import type { TyreSet } from '@/api/tyre-storage'

type TyreSetEvent = NonNullable<TyreSet['events']>[number]

/** Receipts exist for Einlagern only, never for Auslagern. */
export function isReceiptEvent(event: Pick<TyreSetEvent, 'eventType'>): boolean {
  return event.eventType === 'CHECK_IN'
}

/** The newest CHECK_IN event of a stored set: the one the receipt action after Einlagern belongs to. */
export function latestReceiptEvent(tyreSet: TyreSet): TyreSetEvent | null {
  let latest: TyreSetEvent | null = null
  for (const event of tyreSet.events ?? []) {
    if (!isReceiptEvent(event)) continue
    if (!latest || new Date(event.occurredAt).getTime() > new Date(latest.occurredAt).getTime()) latest = event
  }
  return latest
}
