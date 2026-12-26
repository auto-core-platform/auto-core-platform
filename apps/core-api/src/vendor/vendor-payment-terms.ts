export type VendorPaymentTerms = {
  paymentTermDays?: number | null;
  skontoDays?: number | null;
  skontoPercent?: number | null;
};

/** Skonto needs days and percent together, and its window ends before the net due date. */
export function paymentTermsProblem(
  terms: VendorPaymentTerms,
): 'INCOMPLETE' | 'WINDOW_TOO_LONG' | null {
  const hasDays = terms.skontoDays != null;
  if (hasDays !== (terms.skontoPercent != null)) return 'INCOMPLETE';
  // No net days means the 30-day default.
  const netDays = terms.paymentTermDays ?? 30;
  return hasDays && terms.skontoDays! >= netDays ? 'WINDOW_TOO_LONG' : null;
}
