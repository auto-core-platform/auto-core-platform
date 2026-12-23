import { maskBic, maskIban } from './vendor-bank.js';

/** A full vendor row as Prisma returns it; legal entity accounts have no own_customer_number and stay untouched. */
function isVendorRow(value: object): value is Record<string, unknown> {
  return 'iban' in value && 'own_customer_number' in value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const masked = (value: unknown, mask: (raw: string) => string) =>
  typeof value === 'string' ? mask(value) : value;

/** Copy of a response body with IBAN and BIC of every contained vendor masked (AUT-3702). */
export function maskVendorBankDetails(body: unknown): unknown {
  if (Array.isArray(body)) return body.map(maskVendorBankDetails);
  if (!isPlainObject(body)) return body;
  const copy = Object.fromEntries(
    Object.entries(body).map(([key, value]) => [
      key,
      maskVendorBankDetails(value),
    ]),
  );
  if (!isVendorRow(body)) return copy;
  return {
    ...copy,
    iban: masked(body.iban, maskIban),
    bic: masked(body.bic, maskBic),
  };
}
