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
  lastSaved,
  formChanged,
  canEdit,
  editable,
  busy,
  lastFailed,
}: {
  /** The serialized trade-in the form holds, or null while it is incomplete or invalid. */
  input: string | null
  /** The serialized trade-in that is stored, or null when none is. */
  lastSaved: string | null
  /** The raw form differs from what was last loaded or saved. */
  formChanged: boolean
  canEdit: boolean
  editable: boolean
  busy: boolean
  lastFailed: string | null
}): TradeInUnsaved {
  // A complete form is compared as it is sent, so a trailing space or "5000.00" is no edit.
  const edited = input === null ? formChanged : input !== lastSaved
  const open = canEdit && edited && input !== null
  return {
    pending: busy || (open && input !== lastFailed),
    failed: open && input === lastFailed,
    unsavable: editable && edited && input === null,
  }
}
