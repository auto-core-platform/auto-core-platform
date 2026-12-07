import { ConflictException } from '@nestjs/common';

/** Target changed since the proposal was made; the proposal stays decidable (AUT-2220). */
export const STALE_PROPOSAL_TARGET_MESSAGE =
  'Order changed since the proposal was made; please review';

export class StaleProposalTargetException extends ConflictException {
  constructor() {
    super(STALE_PROPOSAL_TARGET_MESSAGE);
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
