/**
 * A retired customer car that becomes dealer stock again is in use again (AUT-3642). Stock vehicles
 * cannot be reactivated by hand, so every write that moves a vehicle into stock spreads this in.
 */
export const ACTIVE_AGAIN = {
  decommissioned_at: null,
  decommission_reason: null,
} as const;
