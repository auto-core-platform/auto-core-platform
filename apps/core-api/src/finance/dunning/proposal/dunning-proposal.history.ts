/** A position of an earlier notice that is not cancelled. */
export type NoticedPosition = {
  level: number;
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
