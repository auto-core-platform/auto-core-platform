/** A consent or receipt that is still active (no end date), not yet expired, or on legal hold. */
export function stillRequired(now: Date) {
  return {
    OR: [
      { retain_until: null },
      { retain_until: { gte: now } },
      { legal_hold: true },
    ],
  };
}
