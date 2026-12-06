/**
 * AUT-1882: `vehicles.year` is NOT NULL, so a vehicle created from a booking
 * request without verified data stores 0 (with empty make/model) instead of an
 * invented value. Clients treat make/model empty or year 0 as "incomplete".
 */
export const UNKNOWN_VEHICLE_YEAR = 0;

/** The year, or `null` when unknown (<= 0), so labels and PDFs never print `0`. */
export function knownVehicleYear(
  year: number | null | undefined,
): number | null {
  return year != null && year > 0 ? year : null;
}

/** "Make Model (Year)" for documents; unknown parts are left out instead of printing blanks or `0`. */
export function formatVehicleHeading(
  vehicle: { make: string; model: string; year: number | null | undefined },
  escape: (value: string | number) => string,
): string {
  const name = [vehicle.make, vehicle.model]
    .map((part) => part.trim())
    .filter(Boolean)
    .map(escape)
    .join(' ');
  const year = knownVehicleYear(vehicle.year);
  if (year === null) return name;
  return name ? `${name} (${year})` : String(year);
}
