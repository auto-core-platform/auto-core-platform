const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Expiry of a public API proposal: `min(created_at + 7 days, scheduled_start_at)` (ADR-0042 section 4), so a
 * request for a slot that has passed cannot be approved.
 */
export function publicProposalExpiresAt(
  payload: unknown,
  now: Date = new Date(),
): Date {
  const cap = now.getTime() + SEVEN_DAYS_MS;
  const start =
    payload && typeof payload === 'object'
      ? Date.parse(
          String((payload as Record<string, unknown>).scheduled_start_at),
        )
      : Number.NaN;
  return new Date(Number.isNaN(start) ? cap : Math.min(cap, start));
}
