/** AUT-4622: the bring-time inputs of a booking or move, and what of them is sent. */
export type BringFields = {
  /** ISO instant; empty = the site default (or the start of the work). */
  bringAt: string
  customerWaits: boolean
  keyDrop: boolean
}

export const EMPTY_BRING_FIELDS: BringFields = { bringAt: '', customerWaits: false, keyDrop: false }

/** Only what the adviser filled in. */
export function bringPayload(fields: BringFields) {
  if (fields.customerWaits) return { customerWaits: true }
  return {
    ...(fields.bringAt ? { bringAt: fields.bringAt } : {}),
    ...(fields.keyDrop ? { keyDrop: true } : {}),
  }
}

/** Only what changed against the booked appointment; an emptied time goes back to the default. */
export function changedBringPayload(booked: BringFields, fields: BringFields) {
  return {
    ...(fields.bringAt !== booked.bringAt && !fields.customerWaits ? { bringAt: fields.bringAt || null } : {}),
    ...(fields.customerWaits !== booked.customerWaits ? { customerWaits: fields.customerWaits } : {}),
    ...(fields.keyDrop !== booked.keyDrop && !fields.customerWaits ? { keyDrop: fields.keyDrop } : {}),
  }
}

/** What a stored order shows in the move dialog; the time only when it differs from the start of the work. */
export function storedBringFields(
  order: { bring_at?: string | Date | null; customer_waits?: boolean | null; key_drop?: boolean | null },
  startIso: string,
): BringFields {
  const start = Date.parse(startIso)
  const stored = order.bring_at ? new Date(order.bring_at).getTime() : start
  const bringAt = Math.min(stored, start)
  const keyDrop = order.key_drop ?? false
  return {
    bringAt: bringAt < start || keyDrop ? new Date(bringAt).toISOString() : '',
    customerWaits: order.customer_waits ?? false,
    keyDrop,
  }
}
