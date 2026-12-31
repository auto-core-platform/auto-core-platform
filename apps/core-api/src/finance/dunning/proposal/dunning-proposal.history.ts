/** A position of an earlier notice that is not cancelled. */
export type NoticedPosition = {
  level: number;
  holds_b2b_flat_fee: boolean;
  notice: { sent_at: Date | null; snapshot: unknown };
};

/**
 * AUT-1083: no further level while an earlier notice is not sent, or through the last day of the payment deadline
 * printed on it (Vienna calendar day).
 */
export function awaitsEarlierNotice(
  history: readonly NoticedPosition[],
  today: string,
): boolean {
  return history.some(({ notice }) => {
    if (!notice.sent_at) return true;
    const { new_deadline } = notice.snapshot as { new_deadline: string };
    return today <= new_deadline;
  });
}

/** Default under § 286 (3) BGB starts once this many days after the due day have passed. */
const DE_DEFAULT_DAYS = 30;

/**
 * AUT-4872: whether a customer of a German company is in default with an invoice, the condition for any fee. An
 * earlier notice puts them in default once it was sent and its deadline has passed. Time alone does so only for
 * companies: for consumers the invoice would have to say it, and ours does not.
 */
export function isInDefaultDe(input: {
  history: readonly NoticedPosition[];
  today: string;
  overdueDays: number;
  isCompany: boolean;
}): boolean {
  const { history, today, overdueDays, isCompany } = input;
  const reminded = history.length > 0 && !awaitsEarlierNotice(history, today);
  return reminded || (isCompany && overdueDays > DE_DEFAULT_DAYS);
}
