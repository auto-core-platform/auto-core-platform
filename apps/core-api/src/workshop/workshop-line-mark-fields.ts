/** AUT-4775: the two marks as the order response shows them. */
export function lineMarkResponseFields(line: {
  free_of_charge?: boolean | null;
  fitment_notes?: string | null;
  fitment_confirmed_at?: Date | null;
}) {
  const fitmentNotes = line.fitment_notes?.trim();
  return {
    ...(line.free_of_charge ? { isFreeOfCharge: true } : {}),
    ...(fitmentNotes ? { fitmentNotes } : {}),
    ...(fitmentNotes && line.fitment_confirmed_at
      ? { fitmentConfirmedAt: line.fitment_confirmed_at.toISOString() }
      : {}),
  };
}
