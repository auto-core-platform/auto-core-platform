import { ScannerBusinessError } from '../scanner-errors.js';

/**
 * Customer order refusals (ADR-0044 section 10) with their `A<T>07<II>` codes. Type 1 is a request the scanner
 * must fix, type 2 a refusal by the order's state or by a rule. `DisplayMessage` texts live under
 * `scanner.errors.<code>` in `integrations.json`.
 */
export const ORDER_REFUSALS = {
  AMBIGUOUS_NUMBER: [
    'A10702',
    'The number belongs to a sales and a workshop order.',
  ],
  INVALID_QUANTITY: ['A10703', 'The quantity is not a valid number.'],
  RETURN_VIA_RELEASE: [
    'A20702',
    'Issued quantity cannot be lowered from the scanner.',
  ],
  OVER_ISSUE: ['A20703', 'The quantity exceeds the reserved quantity.'],
  TARGET_CHANGED: ['A20704', 'The target quantity cannot be changed.'],
  ADD_ARTICLE: ['A20705', 'Parts cannot be added to a workshop order.'],
  NOT_ISSUABLE: ['A20706', 'The line has no reserved stock to issue.'],
  NO_TOTE: ['A20707', 'No free staging tote is available.'],
  DELIVER_ALL_SHORT: ['A20708', 'A line cannot be issued completely.'],
  ADD_SALES_ARTICLE: ['A20709', 'Parts cannot be added to a sales order.'],
  SALES_SHORT: ['A20710', 'Not enough free stock to pick this quantity.'],
  SALES_CANCELLED: ['A20712', 'The sales order is cancelled.'],
  SALES_DRAFT: ['A20714', 'The sales order is still a draft.'],
  SALES_INVOICED: ['A20715', 'The sales order is already invoiced.'],
  SALES_DELIVERED: ['A20716', 'The sales order is already handed over.'],
  CREDIT_LIMIT: [
    'A20713',
    'Credit limit exceeded. Complete the order in the web app.',
  ],
} as const satisfies Record<string, readonly [string, string]>;

export function orderRefusal(
  key: keyof typeof ORDER_REFUSALS,
): ScannerBusinessError {
  const [code, message] = ORDER_REFUSALS[key];
  return new ScannerBusinessError(code, message);
}
