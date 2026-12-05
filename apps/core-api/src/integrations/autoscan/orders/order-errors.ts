import { ScannerBusinessError } from '../scanner-errors.js';

/**
 * Customer order refusals (ADR-0044 section 10) with their `A<T>07<II>` codes. Type 1 is a request the scanner
 * must fix, type 2 a refusal by the order's state or by a rule. `DisplayMessage` texts live under
 * `scanner.errors.<code>` in `integrations.json`.
 */
export const ORDER_REFUSALS = {
  AMBIGUOUS_NUMBER: [
    'A10701',
    'The number belongs to a sales and a workshop order.',
  ],
  INVALID_QUANTITY: ['A10702', 'The quantity is not a valid number.'],
  RETURN_VIA_RELEASE: [
    'A20701',
    'Issued quantity cannot be lowered from the scanner.',
  ],
  OVER_ISSUE: ['A20702', 'The quantity exceeds the reserved quantity.'],
  TARGET_CHANGED: ['A20703', 'The target quantity cannot be changed.'],
  ADD_ARTICLE: ['A20704', 'Parts cannot be added to a workshop order.'],
  NOT_ISSUABLE: ['A20705', 'The line has no reserved stock to issue.'],
  NO_TOTE: ['A20706', 'No free staging tote is available.'],
  DELIVER_ALL_SHORT: ['A20707', 'A line cannot be issued completely.'],
} as const satisfies Record<string, readonly [string, string]>;

export function orderRefusal(
  key: keyof typeof ORDER_REFUSALS,
): ScannerBusinessError {
  const [code, message] = ORDER_REFUSALS[key];
  return new ScannerBusinessError(code, message);
}
