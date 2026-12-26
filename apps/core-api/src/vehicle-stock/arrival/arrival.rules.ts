import { VehicleTransportClaimParty } from '@prisma/client';

/** AUT-4603: a car with damage or missing parts is not deliverable. */
export function hasArrivalFindings(input: {
  damages?: readonly unknown[];
  missing_items?: readonly string[];
}): boolean {
  return (
    (input.damages?.length ?? 0) > 0 || (input.missing_items?.length ?? 0) > 0
  );
}

/** Damage goes against the carrier, missing equipment against the manufacturer. */
export function claimPartiesFor(input: {
  damages?: readonly unknown[];
  missing_items?: readonly string[];
}): VehicleTransportClaimParty[] {
  const parties: VehicleTransportClaimParty[] = [];
  if (input.damages?.length) parties.push(VehicleTransportClaimParty.CARRIER);
  if (input.missing_items?.length) {
    parties.push(VehicleTransportClaimParty.MANUFACTURER);
  }
  return parties;
}

/** `YYYY-MM-DD` as the UTC midnight a `@db.Date` column stores. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The follow-up date of a claim, or null when the carrier has no number of days. */
export function followUpDate(
  reportedOn: Date,
  days: number | null | undefined,
): Date | null {
  if (days === null || days === undefined) return null;
  const result = new Date(reportedOn);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}
