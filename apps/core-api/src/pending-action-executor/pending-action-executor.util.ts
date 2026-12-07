import { ConflictException } from '@nestjs/common';

/** Target changed since the proposal was made; the proposal stays decidable (AUT-2220). */
export class StaleProposalTargetException extends ConflictException {}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
