import { ScannerBusinessError } from '../scanner-errors.js';

/**
 * Inventory acquisition refusals (ADR-0044 section 8) with their `A<T>05<II>` codes. A count that is not open
 * any more is a type-2 conflict and an unknown count, line, article or bin a type-4 not found: both use the
 * generic texts. `DisplayMessage` texts live under `scanner.errors.<code>` in `integrations.json`.
 */
export const INVENTORY_REFUSALS = {
  INVALID_QUANTITY: ['A10502', 'The count is not a valid number.'],
} as const satisfies Record<string, readonly [string, string]>;

export function inventoryRefusal(
  key: keyof typeof INVENTORY_REFUSALS,
): ScannerBusinessError {
  const [code, message] = INVENTORY_REFUSALS[key];
  return new ScannerBusinessError(code, message);
}
