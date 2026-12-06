import { ScannerBusinessError } from '../scanner-errors.js';

/**
 * Article storing refusals (ADR-0044 section 7) with their `A<T>04<II>` codes. Type 1 is a request the scanner
 * must fix, type 2 a refusal by a rule. An unknown line or bin is a type-4 not found. `DisplayMessage` texts
 * live under `scanner.errors.<code>` in `integrations.json`.
 */
export const STORING_REFUSALS = {
  INVALID_QUANTITY: ['A10402', 'The quantity is not a valid number.'],
  ABOVE_OPEN: ['A20402', 'The quantity exceeds what is still to be stored.'],
} as const satisfies Record<string, readonly [string, string]>;

export function storingRefusal(
  key: keyof typeof STORING_REFUSALS,
): ScannerBusinessError {
  const [code, message] = STORING_REFUSALS[key];
  return new ScannerBusinessError(code, message);
}
