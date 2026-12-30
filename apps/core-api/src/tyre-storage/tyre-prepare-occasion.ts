/**
 * Why a booked order is in the shop, and whether that visit calls for the stored wheels (AUT-4163).
 * The appointment type is kept as a task named after it; phone bookings are free text.
 */

/** "Reifenwechsel", "Räder tauschen", "Winterreifen montieren", "umstecken", "tyre change"; not "Radlager wechseln". */
const TYRE_CHANGE_TEXT =
  /(?<!\p{L})(?:sommer|winter)?-?(?:reifen|räder|raeder|rad)(?:satz)?[\s-]*(?:wechs|tausch|montier|aufzieh|umsteck)|(?<!\p{L})(?:sommer|winter)(?:reifen|räder|raeder)(?!\p{L})|(?<!\p{L})umstecken|(?<!\p{L})(?:tyre|tire|wheel)s?[\s-]*(?:change|swap)/iu;

export interface OccasionSource {
  reported_issue?: string | null;
  tasks?: Array<{ title: string; customer_declined_at: Date | null }>;
}

/** Reported issue and planned tasks, without what the customer declined. */
function occasionParts(order: OccasionSource): string[] {
  const titles = (order.tasks ?? [])
    .filter((task) => !task.customer_declined_at)
    .map((task) => task.title);
  const parts = [order.reported_issue ?? '', ...titles]
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

/** `typeName` is the tenant's current name of the tyre change appointment type, which may be renamed. */
export function occasionOf(
  order: OccasionSource,
  typeName: string | undefined,
): { occasion: string | null; tyreChange: boolean } {
  const parts = occasionParts(order);
  return {
    occasion: parts.join(' · ') || null,
    tyreChange: parts.some(
      (part) => part === typeName || TYRE_CHANGE_TEXT.test(part),
    ),
  };
}
