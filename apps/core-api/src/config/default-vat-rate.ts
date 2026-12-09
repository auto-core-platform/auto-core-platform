export const FALLBACK_DEFAULT_VAT_RATE = '20';

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

export function isValidDefaultVatRate(raw: string): boolean {
  if (!PERCENT_PATTERN.test(raw)) {
    return false;
  }
  const value = Number(raw);
  return value >= 0 && value <= 100;
}

export function resolveDefaultVatRate(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') {
    return FALLBACK_DEFAULT_VAT_RATE;
  }
  if (!isValidDefaultVatRate(trimmed)) {
    throw new Error('DEFAULT_VAT_RATE must be a percentage between 0 and 100.');
  }
  return trimmed;
}
