export type TradeInUnsaved = {
  /** A save is running or still has to be sent. */
  pending: boolean
  /** The shown values were refused. */
  failed: boolean
  /** Edited, but incomplete or invalid, so it cannot be saved. */
  unsavable: boolean
}

export function tradeInUnsaved({
  input,
  edited,
  canEdit,
  editable,
  busy,
  lastFailed,
}: {
  /** The serialized trade-in the form holds, or null while it is incomplete or invalid. */
  input: string | null
  edited: boolean
  canEdit: boolean
  editable: boolean
  busy: boolean
  lastFailed: string | null
}): TradeInUnsaved {
  const open = canEdit && edited && input !== null
  return {
    pending: busy || (open && input !== lastFailed),
    failed: open && input === lastFailed,
    unsavable: editable && edited && input === null,
  }
}
