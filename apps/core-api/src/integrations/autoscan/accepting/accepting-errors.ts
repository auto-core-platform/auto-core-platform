import { ScannerBusinessError } from '../scanner-errors.js';

/**
 * Article accepting refusals (ADR-0044 section 7) with their `A<T>03<II>` codes. Type 1 is a request the scanner
 * must fix, type 2 a refusal by a rule. An order that is not receivable any more is the generic type-2 text, an
 * unknown or foreign order a type-4 not found. `DisplayMessage` texts live under `scanner.errors.<code>` in
 * `integrations.json`.
 */
export const ACCEPTING_REFUSALS = {
  INVALID_QUANTITY: ['A10302', 'The quantity is not a valid number.'],
  OVER_RECEIPT: ['A20302', 'The quantity exceeds the ordered quantity.'],
  NOT_ON_ORDER: ['A20304', 'The article is not on the purchase order.'],
  REVERSAL_ABOVE_CAP: [
    'A20305',
    'The quantity cannot be taken back from this line.',
  ],
} as const satisfies Record<string, readonly [string, string]>;

export function acceptingRefusal(
  key: keyof typeof ACCEPTING_REFUSALS,
): ScannerBusinessError {
  const [code, message] = ACCEPTING_REFUSALS[key];
  return new ScannerBusinessError(code, message);
}
