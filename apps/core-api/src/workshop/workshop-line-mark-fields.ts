import { WorkshopLineItemType } from '@prisma/client';

/**
 * AUT-4775: the catalog fitment note of a part. Other lines use the column for their own text (a loaner fee
 * keeps its reason there), which is no fitment claim.
 */
export function partFitmentNote(line: {
  type: WorkshopLineItemType;
  fitment_notes?: string | null;
}): string {
  return line.type === WorkshopLineItemType.PART
    ? (line.fitment_notes?.trim() ?? '')
    : '';
}

/** AUT-4775: the two marks as the order response shows them. */
export function lineMarkResponseFields(line: {
  type: WorkshopLineItemType;
  free_of_charge?: boolean | null;
  fitment_notes?: string | null;
  fitment_confirmed_at?: Date | null;
}) {
  const fitmentNotes = partFitmentNote(line);
  return {
    ...(line.free_of_charge ? { isFreeOfCharge: true } : {}),
    ...(fitmentNotes ? { fitmentNotes } : {}),
    ...(fitmentNotes && line.fitment_confirmed_at
      ? { fitmentConfirmedAt: line.fitment_confirmed_at.toISOString() }
      : {}),
  };
}
