import { LoanerChargeKind, LoanerChargeTaxType } from '@prisma/client';

export const LOANER_CHARGE_KINDS = Object.values(LoanerChargeKind);

/** Austria and Germany agree (decision of the ticket): fines and damage are compensation, not a supply. */
export const DEFAULT_LOANER_CHARGE_TAX_TYPES: Record<
  LoanerChargeKind,
  LoanerChargeTaxType
> = {
  FUEL: 'STANDARD',
  EXTRA_KM: 'STANDARD',
  CLEANING: 'STANDARD',
  TOLL: 'STANDARD',
  FINE: 'NON_TAXABLE',
  FINE_HANDLING: 'STANDARD',
  DAMAGE: 'NON_TAXABLE',
};

export const LOANER_CHARGE_LABELS: Record<LoanerChargeKind, string> = {
  FUEL: 'Kraftstoff',
  EXTRA_KM: 'Mehrkilometer',
  CLEANING: 'Reinigung',
  TOLL: 'Maut',
  FINE: 'Weiterverrechnete Strafe',
  FINE_HANDLING: 'Bearbeitungsgebühr Strafe',
  DAMAGE: 'Schaden am Leihwagen',
};

/** Printed reason of a 0 % line that is not taxable. */
export const LOANER_NON_TAXABLE_REASON = 'Schadenersatz';
const NON_TAXABLE_SUFFIX = '(nicht steuerbar, Schadenersatz)';

export const LOANER_CHARGE_MAX_PER_REQUEST = 10;
/** About 700 KB file; images are downscaled by the client. */
export const LOANER_CHARGE_MAX_ATTACHMENT_CHARS = 1_000_000;
export const LOANER_CHARGE_ATTACHMENT_PATTERN =
  /^data:(?:image\/(?:jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/]+=*$/;

export function loanerChargeDescription(
  kind: LoanerChargeKind,
  taxType: LoanerChargeTaxType,
): string {
  const label = LOANER_CHARGE_LABELS[kind];
  return taxType === 'NON_TAXABLE' ? `${label} ${NON_TAXABLE_SUFFIX}` : label;
}

/** Stored overrides over the defaults; unknown keys and values are ignored. */
export function resolveLoanerChargeTaxTypes(
  stored: unknown,
): Record<LoanerChargeKind, LoanerChargeTaxType> {
  const result = { ...DEFAULT_LOANER_CHARGE_TAX_TYPES };
  if (!stored || typeof stored !== 'object') return result;
  for (const kind of LOANER_CHARGE_KINDS) {
    const value = (stored as Record<string, unknown>)[kind];
    if (value === 'STANDARD' || value === 'NON_TAXABLE') result[kind] = value;
  }
  return result;
}

const german = (value: number, digits: number) =>
  value.toLocaleString('de-AT', {
    minimumFractionDigits: digits,
    maximumFractionDigits: 2,
  });

/** Missing litres x price, plus the flat fee; null when nothing is missing or the basis is unknown. */
export function computeLoanerFuelCharge(input: {
  tankLiters: number | null;
  priceCentsPerLiter: number | null;
  flatFeeCents: number | null;
  fuelOut: number | null;
  fuelIn: number;
}): { amountCents: number; description: string } | null {
  const { tankLiters, priceCentsPerLiter, fuelOut, fuelIn } = input;
  if (!tankLiters || !priceCentsPerLiter || fuelOut == null) return null;
  const missingPercent = fuelOut - fuelIn;
  if (missingPercent <= 0) return null;
  const liters = (tankLiters * missingPercent) / 100;
  const flatFee = input.flatFeeCents ?? 0;
  const amountCents = Math.round(liters * priceCentsPerLiter) + flatFee;
  const flatText = flatFee ? ` + Pauschale ${german(flatFee / 100, 2)} €` : '';
  return {
    amountCents,
    description: `Kraftstoff: ${missingPercent} % von ${tankLiters} l = ${german(liters, 0)} l × ${german(priceCentsPerLiter / 100, 2)} €/l${flatText}`,
  };
}
