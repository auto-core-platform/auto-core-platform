/** AUT-2561: de-AT date (dd.MM.yyyy) of a `YYYY-MM-DD` Stichtag. */
function formatDeAtDay(isoDay: string): string {
  const [year, month, day] = isoDay.slice(0, 10).split('-');
  return `${day}.${month}.${year}`;
}

/**
 * AUT-2561: a typed name wins; otherwise "Inventur <Datum> – <Bereich>" where
 * Bereich is the count's root location, else the site name.
 */
export function resolveInventoryCountName(input: {
  typed?: string | null;
  effectiveDate: string;
  areaName: string;
}): string {
  const typed = input.typed?.trim();
  if (typed) return typed;
  return `Inventur ${formatDeAtDay(input.effectiveDate)} – ${input.areaName}`;
}
