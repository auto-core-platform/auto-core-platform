/** True when a statement's balances and bookings differ (decimal string from the API). */
export function hasBalanceDifference(difference: string | null | undefined): difference is string {
  return Boolean(difference) && Number(difference) !== 0
}
