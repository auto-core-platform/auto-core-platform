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
