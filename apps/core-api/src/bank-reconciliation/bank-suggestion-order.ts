/** A suggestion with the due date of its bill, which orders equal scores (AUT-2917). */
export type RankedSuggestion<T> = { dueDate: Date; suggestion: T };

type Sortable = { score: number; invoiceNumber: string; invoiceId: string };

/** Best score first; on a tie the oldest due date, then the invoice number. */
export function compareRankedSuggestions(
  a: RankedSuggestion<Sortable>,
  b: RankedSuggestion<Sortable>,
): number {
  return (
    b.suggestion.score - a.suggestion.score ||
    a.dueDate.getTime() - b.dueDate.getTime() ||
    a.suggestion.invoiceNumber.localeCompare(b.suggestion.invoiceNumber, 'de', {
      numeric: true,
    }) ||
    a.suggestion.invoiceId.localeCompare(b.suggestion.invoiceId)
  );
}
