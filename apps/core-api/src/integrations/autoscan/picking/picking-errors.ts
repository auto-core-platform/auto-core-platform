import { ScannerBusinessError } from '../scanner-errors.js';

/**
 * Tyre hotel pick refusals (ADR-0044 section 14) in the depot order context `06`. Both carry a `DisplayMessage`
 * under `scanner.errors.<code>` in `integrations.json`; the technical message is English and holds no request data.
 */
export const PICKING_REFUSALS = {
  /** Anything but one whole set, or a request whose list and line identities disagree. */
  INVALID_PICK: ['A10604', 'Only one whole set can be picked.'],
  /** The line is not (or no longer) on the list: a stale assignment, a moved set, a foreign site or a forged id. */
  LINE_CHANGED: ['A20604', 'The picking line changed. Refresh the list.'],
} as const satisfies Record<string, readonly [string, string]>;

export function pickingRefusal(
  key: keyof typeof PICKING_REFUSALS,
): ScannerBusinessError {
  const [code, message] = PICKING_REFUSALS[key];
  return new ScannerBusinessError(code, message);
}
